import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  BookUser,
  Check,
  CheckCircle2,
  Filter,
  Phone,
  Search,
  Settings,
  Sparkles,
  X,
} from 'lucide-react-native';
import { customersApi } from '@/api/endpoints';
import { ApiError } from '@/api/http';
import { Button } from '@/components/ui/Button';
import { useI18n } from '@/i18n/I18nProvider';
import { captureHandledException } from '@/observability/sentry';
import { colors, fonts, radius, spacing } from '@/theme/tokens';
import type { UpsertCustomerRequest } from '@/types/api';
import {
  CONTACTS_PAGE_SIZE,
  MAX_PREFIX_SCAN_UNIQUE,
  collectAllContactsByPrefix,
  ensureContactsPermission,
  getDeviceContactsCount,
  loadDeviceContactsPage,
  matchesContactPrefix,
  normalizeBrazilianContactPhone,
  pickSingleDeviceContact,
  stripContactPrefix,
  type DeviceContactEntry,
  type DeviceContactPhone,
  type PrefixScanProgress,
} from '@/utils/phoneContacts';
import { unmaskDigits } from '@/utils/masks';

const BATCH_CHUNK_SIZE = 200;
const SEARCH_DEBOUNCE_MS = 300;
const PREFIX_SUGGESTIONS_PT = ['Cliente', 'Cli', 'Oficina'];
const PREFIX_SUGGESTIONS_EN = ['Client', 'Customer'];

export interface SelectedPhoneContact {
  name: string;
  phone: string;
}

interface SelectedBatchContact {
  rawName: string;
  phone: string;
  matchedPrefix?: string;
}

interface PhoneContactsModalProps {
  visible: boolean;
  mode: 'single' | 'batch';
  existingPhones?: string[];
  onClose: () => void;
  onSelectSingle?: (contact: SelectedPhoneContact) => void;
  onBatchImported?: (summary: { importedCount: number; duplicatesSkipped: number }) => void;
}

type LoadState = 'loading' | 'ready' | 'denied' | 'unsupported' | 'error';
type SearchFilterMode = 'contains' | 'prefix';

export function PhoneContactsModal({
  visible,
  mode,
  existingPhones = [],
  onClose,
  onSelectSingle,
  onBatchImported,
}: PhoneContactsModalProps) {
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      {visible ? (
        <PhoneContactsModalBody
          mode={mode}
          existingPhones={existingPhones}
          onClose={onClose}
          onSelectSingle={onSelectSingle}
          onBatchImported={onBatchImported}
        />
      ) : null}
    </Modal>
  );
}

function PhoneContactsModalBody({
  mode,
  existingPhones = [],
  onClose,
  onSelectSingle,
  onBatchImported,
}: Omit<PhoneContactsModalProps, 'visible'>) {
  const { locale } = useI18n();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [canAskAgain, setCanAskAgain] = useState(true);
  const [totalDeviceCount, setTotalDeviceCount] = useState<number | null>(null);
  const [contacts, setContacts] = useState<DeviceContactEntry[]>([]);
  const [nextOffset, setNextOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterMode, setFilterMode] = useState<SearchFilterMode>('contains');
  const [stripPrefixEnabled, setStripPrefixEnabled] = useState(true);
  const [prefixScanning, setPrefixScanning] = useState(false);
  const [prefixScanProgress, setPrefixScanProgress] = useState<PrefixScanProgress | null>(null);
  const [prefixScanNotice, setPrefixScanNotice] = useState<{ prefix: string; text: string } | null>(
    null
  );
  // Map of contactId -> selected contact payload (batch mode)
  const [selectedMap, setSelectedMap] = useState<Record<string, SelectedBatchContact>>({});
  // Override preferred phone per contact when contact has multiple numbers
  const [phoneChoiceMap, setPhoneChoiceMap] = useState<Record<string, string>>({});

  const requestSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const initialLoadedRef = useRef(false);
  const lastQueryRef = useRef('');
  const lastPrefixOnlyRef = useRef(false);
  const prefixScanSignalRef = useRef<{ cancelled: boolean } | null>(null);

  const isPrefixMode = mode === 'batch' && filterMode === 'prefix';
  const activePrefix = isPrefixMode ? debouncedSearch : '';

  const existingPhoneSet = useMemo(() => {
    const set = new Set<string>();
    for (const raw of existingPhones) {
      const rawDigits = unmaskDigits(raw);
      if (rawDigits) set.add(rawDigits);
      const normalized = normalizeBrazilianContactPhone(raw);
      if (normalized) set.add(normalized);
    }
    return set;
  }, [existingPhones]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchText.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchText]);

  // Cancel any in-flight prefix scan on unmount
  useEffect(() => {
    return () => {
      if (prefixScanSignalRef.current) {
        prefixScanSignalRef.current.cancelled = true;
      }
    };
  }, []);

  const handleCancelPrefixScan = useCallback(() => {
    if (prefixScanSignalRef.current) {
      prefixScanSignalRef.current.cancelled = true;
    }
  }, []);

  const handleRetryLoad = useCallback(() => {
    initialLoadedRef.current = false;
    setErrorDetail(null);
    setLoadState('loading');
    setReloadTick((n) => n + 1);
  }, []);

  // Initial permission check + first page load
  useEffect(() => {
    let cancelled = false;
    const seq = ++requestSeqRef.current;

    async function bootstrap() {
      const permission = await ensureContactsPermission();
      if (cancelled || seq !== requestSeqRef.current) return;

      if (permission.status === 'unsupported') {
        setLoadState('unsupported');
        return;
      }
      if (permission.status === 'denied') {
        setCanAskAgain(permission.canAskAgain);
        setLoadState('denied');
        return;
      }

      const [totalCount, firstPage] = await Promise.all([
        getDeviceContactsCount(),
        loadDeviceContactsPage({
          offset: 0,
          limit: CONTACTS_PAGE_SIZE,
          nameQuery: lastQueryRef.current,
          prefixOnly: lastPrefixOnlyRef.current,
        }),
      ]);

      if (cancelled || seq !== requestSeqRef.current) return;

      setTotalDeviceCount(totalCount);
      setContacts(firstPage.contacts);
      setNextOffset(firstPage.nextOffset);
      setHasMore(firstPage.hasMore);
      initialLoadedRef.current = true;
      setLoadState('ready');
    }

    void bootstrap().catch((err: unknown) => {
      captureHandledException(
        err,
        { feature: 'phone_contacts', stage: 'initial_load' },
        { mode }
      );
      if (!cancelled && seq === requestSeqRef.current) {
        setErrorDetail(err instanceof Error ? err.message : null);
        setLoadState('error');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [reloadTick, mode]);

  // Native SQLite search when debounced query or filterMode changes after initial load
  useEffect(() => {
    lastQueryRef.current = debouncedSearch;
    lastPrefixOnlyRef.current = isPrefixMode;

    if (prefixScanSignalRef.current) {
      prefixScanSignalRef.current.cancelled = true;
    }

    if (!initialLoadedRef.current || loadState !== 'ready') {
      return;
    }

    let cancelled = false;
    const seq = ++requestSeqRef.current;
    loadingMoreRef.current = false;
    setIsLoadingMore(false);
    setIsSearching(true);

    void loadDeviceContactsPage({
      offset: 0,
      limit: CONTACTS_PAGE_SIZE,
      nameQuery: debouncedSearch,
      prefixOnly: isPrefixMode,
    })
      .then((page) => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setContacts(page.contacts);
        setNextOffset(page.nextOffset);
        setHasMore(page.hasMore);
        setIsSearching(false);
      })
      .catch((err: unknown) => {
        captureHandledException(
          err,
          { feature: 'phone_contacts', stage: 'search' },
          { mode, hasQuery: Boolean(debouncedSearch), prefixOnly: isPrefixMode }
        );
        if (!cancelled && seq === requestSeqRef.current) {
          setIsSearching(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [debouncedSearch, isPrefixMode, loadState, mode]);

  const handleLoadMore = useCallback(() => {
    if (
      loadState !== 'ready' ||
      !hasMore ||
      isSearching ||
      prefixScanning ||
      loadingMoreRef.current
    ) {
      return;
    }

    const seq = requestSeqRef.current;
    loadingMoreRef.current = true;
    setIsLoadingMore(true);

    void loadDeviceContactsPage({
      offset: nextOffset,
      limit: CONTACTS_PAGE_SIZE,
      nameQuery: debouncedSearch,
      prefixOnly: isPrefixMode,
    })
      .then((page) => {
        if (seq !== requestSeqRef.current) return;
        setContacts((prev) => {
          const existingIds = new Set(prev.map((c) => c.id));
          const merged = [...prev];
          for (const entry of page.contacts) {
            if (!existingIds.has(entry.id)) {
              existingIds.add(entry.id);
              merged.push(entry);
            }
          }
          return merged;
        });
        setNextOffset(page.nextOffset);
        setHasMore(page.hasMore);
      })
      .catch((err: unknown) => {
        captureHandledException(
          err,
          { feature: 'phone_contacts', stage: 'load_more' },
          { mode, offset: nextOffset, prefixOnly: isPrefixMode }
        );
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          loadingMoreRef.current = false;
          setIsLoadingMore(false);
        }
      });
  }, [loadState, hasMore, isSearching, prefixScanning, nextOffset, debouncedSearch, isPrefixMode, mode]);

  const getActivePhone = useCallback(
    (entry: DeviceContactEntry): DeviceContactPhone => {
      const chosen = phoneChoiceMap[entry.id];
      if (chosen) {
        const found = entry.phones.find((p) => p.normalized === chosen);
        if (found) return found;
      }
      const firstNew = entry.phones.find((p) => !existingPhoneSet.has(p.normalized));
      return firstNew ?? entry.phones[0];
    },
    [phoneChoiceMap, existingPhoneSet]
  );

  // While debounce is pending, keep currently loaded list responsive
  const visibleContacts = useMemo(() => {
    const q = searchText.trim();
    if (!q || q.toLowerCase() === debouncedSearch.toLowerCase()) {
      return contacts;
    }
    if (isPrefixMode) {
      return contacts.filter((c) => matchesContactPrefix(c.name, q));
    }
    const qLower = q.toLowerCase();
    const qDigits = unmaskDigits(searchText);
    return contacts.filter((c) => {
      if (c.name.toLowerCase().includes(qLower)) return true;
      if (qDigits && c.phones.some((p) => p.normalized.includes(qDigits))) return true;
      return false;
    });
  }, [contacts, searchText, debouncedSearch, isPrefixMode]);

  const selectableVisible = useMemo(() => {
    return visibleContacts.filter((entry) => {
      const active = getActivePhone(entry);
      return !existingPhoneSet.has(active.normalized);
    });
  }, [visibleContacts, getActivePhone, existingPhoneSet]);

  const selectedList = useMemo<SelectedPhoneContact[]>(() => {
    return Object.values(selectedMap).map((item) => ({
      name:
        stripPrefixEnabled && item.matchedPrefix
          ? stripContactPrefix(item.rawName, item.matchedPrefix)
          : item.rawName,
      phone: item.phone,
    }));
  }, [selectedMap, stripPrefixEnabled]);

  let stripPreviewSample: { before: string; after: string } | null = null;
  if (activePrefix && stripPrefixEnabled) {
    for (const entry of visibleContacts) {
      const cleaned = stripContactPrefix(entry.name, activePrefix);
      if (cleaned !== entry.name) {
        stripPreviewSample = { before: entry.name, after: cleaned };
        break;
      }
    }
  }

  const handleSelectAllByPrefix = useCallback(async () => {
    const prefix = activePrefix.trim();
    if (!prefix || prefixScanning) return;

    const signal = { cancelled: false };
    prefixScanSignalRef.current = signal;
    setPrefixScanning(true);
    setPrefixScanProgress({
      scannedRaw: 0,
      matchedUnique: 0,
      skippedDuplicates: 0,
      skippedExisting: 0,
    });
    setPrefixScanNotice(null);

    try {
      const alreadySelectedPhones = new Set<string>(
        Object.values(selectedMap).map((item) => item.phone)
      );
      const result = await collectAllContactsByPrefix(prefix, {
        existingPhones: existingPhoneSet,
        alreadySelectedPhones,
        maxResults: MAX_PREFIX_SCAN_UNIQUE,
        signal,
        onProgress: (progress) => {
          if (!signal.cancelled) {
            setPrefixScanProgress(progress);
          }
        },
      });

      if (result.contacts.length > 0) {
        setSelectedMap((prev) => {
          const next = { ...prev };
          const usedPhones = new Set<string>(Object.values(next).map((c) => c.phone));
          for (const entry of result.contacts) {
            const active = getActivePhone(entry);
            if (!existingPhoneSet.has(active.normalized) && !usedPhones.has(active.normalized)) {
              next[entry.id] = {
                rawName: entry.name,
                phone: active.normalized,
                matchedPrefix: prefix,
              };
              usedPhones.add(active.normalized);
            }
          }
          return next;
        });

        // Also ensure scanned contacts are visible in the list (capped to keep FlatList snappy)
        setContacts((prev) => {
          const existingIds = new Set(prev.map((c) => c.id));
          const merged = [...prev];
          for (const entry of result.contacts) {
            if (merged.length >= 250) break;
            if (!existingIds.has(entry.id)) {
              existingIds.add(entry.id);
              merged.push(entry);
            }
          }
          return merged;
        });
      }

      const ignoredTotal = result.skippedDuplicates + result.skippedExisting;
      if (result.cancelled) {
        setPrefixScanNotice({
          prefix,
          text:
            locale === 'pt-BR'
              ? `Busca interrompida (${result.contacts.length} adicionados à seleção).`
              : `Scan cancelled (${result.contacts.length} added to selection).`,
        });
      } else if (result.contacts.length === 0) {
        setPrefixScanNotice({
          prefix,
          text:
            ignoredTotal > 0
              ? locale === 'pt-BR'
                ? `Nenhum cliente novo com "${prefix}" (${ignoredTotal} repetidos ou já cadastrados).`
                : `No new contacts starting with "${prefix}" (${ignoredTotal} duplicates or already saved).`
              : locale === 'pt-BR'
                ? `Nenhum contato começando com "${prefix}" foi encontrado.`
                : `No contacts starting with "${prefix}" were found.`,
        });
      } else {
        const capNote = result.reachedCap
          ? locale === 'pt-BR'
            ? ` · limite de ${MAX_PREFIX_SCAN_UNIQUE} por lote`
            : ` · capped at ${MAX_PREFIX_SCAN_UNIQUE} per batch`
          : '';
        const ignoredNote =
          ignoredTotal > 0
            ? locale === 'pt-BR'
              ? ` · ${ignoredTotal} repetidos/já cadastrados ignorados`
              : ` · ${ignoredTotal} duplicates/saved skipped`
            : '';
        setPrefixScanNotice({
          prefix,
          text:
            locale === 'pt-BR'
              ? `${result.contacts.length} ${result.contacts.length === 1 ? 'novo selecionado' : 'novos selecionados'} com "${prefix}"${ignoredNote}${capNote}.`
              : `${result.contacts.length} new selected with "${prefix}"${ignoredNote}${capNote}.`,
        });
      }
    } catch (err) {
      captureHandledException(
        err,
        { feature: 'phone_contacts', stage: 'prefix_scan' },
        { prefixLength: prefix.length }
      );
      Alert.alert(
        locale === 'pt-BR' ? 'Erro ao buscar por prefixo' : 'Prefix scan failed',
        locale === 'pt-BR'
          ? 'Não foi possível concluir a busca por prefixo. Tente novamente.'
          : 'Could not complete the prefix scan. Please try again.'
      );
    } finally {
      if (prefixScanSignalRef.current === signal) {
        prefixScanSignalRef.current = null;
      }
      setPrefixScanning(false);
      setPrefixScanProgress(null);
    }
  }, [activePrefix, existingPhoneSet, getActivePhone, locale, prefixScanning, selectedMap]);

  const handleOpenSystemPicker = useCallback(async () => {
    try {
      const res = await pickSingleDeviceContact();
      if (res.status === 'cancelled' || res.status === 'unsupported') {
        return;
      }
      if (res.status === 'denied') {
        setCanAskAgain(res.canAskAgain);
        setLoadState('denied');
        return;
      }
      if (res.status === 'no_phone') {
        Alert.alert(
          res.name || (locale === 'pt-BR' ? 'Contato sem telefone' : 'No phone number'),
          locale === 'pt-BR'
            ? 'Este contato não possui um número de telefone válido.'
            : 'This contact does not have a valid phone number.'
        );
        return;
      }

      const entry = res.contact;
      if (mode === 'single') {
        if (entry.phones.length === 1) {
          onSelectSingle?.({ name: entry.name, phone: entry.phones[0].normalized });
          onClose();
          return;
        }
        Alert.alert(
          entry.name,
          locale === 'pt-BR' ? 'Escolha qual telefone usar:' : 'Choose a phone number:',
          [
            ...entry.phones.map((p) => ({
              text: p.label ? `${p.formatted} (${p.label})` : p.formatted,
              onPress: () => {
                onSelectSingle?.({ name: entry.name, phone: p.normalized });
                onClose();
              },
            })),
            { text: locale === 'pt-BR' ? 'Cancelar' : 'Cancel', style: 'cancel' },
          ]
        );
        return;
      }

      // Batch mode: prepend picked contact if not in current list and select it if new
      setContacts((prev) =>
        prev.some((c) => c.id === entry.id) ? prev : [entry, ...prev]
      );
      const active = getActivePhone(entry);
      if (existingPhoneSet.has(active.normalized)) {
        Alert.alert(
          entry.name,
          locale === 'pt-BR'
            ? 'Este número já está cadastrado na sua lista de clientes.'
            : 'This phone number is already saved in your customer list.'
        );
        return;
      }
      setSelectedMap((prev) => ({
        ...prev,
        [entry.id]: {
          rawName: entry.name,
          phone: active.normalized,
          matchedPrefix:
            activePrefix && matchesContactPrefix(entry.name, activePrefix)
              ? activePrefix
              : undefined,
        },
      }));
    } catch (err) {
      captureHandledException(
        err,
        { feature: 'phone_contacts', stage: 'system_picker' },
        { mode }
      );
      Alert.alert(
        locale === 'pt-BR' ? 'Não foi possível abrir a agenda' : 'Unable to open contacts',
        locale === 'pt-BR'
          ? 'Use a busca por nome acima para encontrar o contato.'
          : 'Use the name search above to find the contact.'
      );
    }
  }, [activePrefix, existingPhoneSet, getActivePhone, locale, mode, onClose, onSelectSingle]);

  const batchImportMutation = useMutation({
    mutationFn: async (items: SelectedPhoneContact[]) => {
      let importedCount = 0;
      let duplicatesSkipped = 0;
      let invalidSkipped = 0;

      for (let i = 0; i < items.length; i += BATCH_CHUNK_SIZE) {
        const chunk: UpsertCustomerRequest[] = items.slice(i, i + BATCH_CHUNK_SIZE).map((c) => ({
          name: c.name,
          phone: c.phone,
        }));
        const res = await customersApi.batchImport({ customers: chunk });
        importedCount += res.importedCount;
        duplicatesSkipped += res.duplicatesSkipped;
        invalidSkipped += res.invalidSkipped;
      }

      return { importedCount, duplicatesSkipped, invalidSkipped };
    },
    onSuccess: (summary) => {
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
      onBatchImported?.(summary);
      onClose();
    },
    onError: (err) => {
      Alert.alert(
        locale === 'pt-BR' ? 'Erro ao importar contatos' : 'Import failed',
        err instanceof ApiError
          ? err.message
          : locale === 'pt-BR'
            ? 'Não foi possível concluir a importação. Tente novamente.'
            : 'Unable to import contacts. Please try again.'
      );
    },
  });

  const handleSinglePress = (entry: DeviceContactEntry) => {
    if (entry.phones.length === 1) {
      onSelectSingle?.({ name: entry.name, phone: entry.phones[0].normalized });
      onClose();
      return;
    }

    Alert.alert(
      entry.name,
      locale === 'pt-BR' ? 'Escolha qual telefone usar:' : 'Choose a phone number:',
      [
        ...entry.phones.map((p) => ({
          text: p.label ? `${p.formatted} (${p.label})` : p.formatted,
          onPress: () => {
            onSelectSingle?.({ name: entry.name, phone: p.normalized });
            onClose();
          },
        })),
        { text: locale === 'pt-BR' ? 'Cancelar' : 'Cancel', style: 'cancel' },
      ]
    );
  };

  const toggleBatchContact = (entry: DeviceContactEntry) => {
    const active = getActivePhone(entry);
    if (existingPhoneSet.has(active.normalized)) {
      return;
    }

    setSelectedMap((prev) => {
      if (prev[entry.id]) {
        const next = { ...prev };
        delete next[entry.id];
        return next;
      }
      return {
        ...prev,
        [entry.id]: {
          rawName: entry.name,
          phone: active.normalized,
          matchedPrefix:
            activePrefix && matchesContactPrefix(entry.name, activePrefix)
              ? activePrefix
              : undefined,
        },
      };
    });
  };

  const handleCyclePhone = (entry: DeviceContactEntry) => {
    if (entry.phones.length <= 1) return;
    Alert.alert(
      entry.name,
      locale === 'pt-BR' ? 'Selecione o telefone para importar:' : 'Select phone number to import:',
      [
        ...entry.phones.map((p) => ({
          text: existingPhoneSet.has(p.normalized)
            ? `${p.formatted} (${locale === 'pt-BR' ? 'já cadastrado' : 'already saved'})`
            : p.label
              ? `${p.formatted} (${p.label})`
              : p.formatted,
          onPress: () => {
            setPhoneChoiceMap((prev) => ({ ...prev, [entry.id]: p.normalized }));
            setSelectedMap((prev) => {
              if (existingPhoneSet.has(p.normalized)) {
                const next = { ...prev };
                delete next[entry.id];
                return next;
              }
              if (prev[entry.id]) {
                return {
                  ...prev,
                  [entry.id]: { ...prev[entry.id], phone: p.normalized },
                };
              }
              return prev;
            });
          },
        })),
        { text: locale === 'pt-BR' ? 'Cancelar' : 'Cancel', style: 'cancel' },
      ]
    );
  };

  const handleSelectAllNew = () => {
    const next: Record<string, SelectedBatchContact> = { ...selectedMap };
    const usedPhones = new Set<string>(Object.values(next).map((c) => c.phone));
    for (const entry of selectableVisible) {
      const active = getActivePhone(entry);
      if (!existingPhoneSet.has(active.normalized) && !usedPhones.has(active.normalized)) {
        next[entry.id] = {
          rawName: entry.name,
          phone: active.normalized,
          matchedPrefix:
            activePrefix && matchesContactPrefix(entry.name, activePrefix)
              ? activePrefix
              : undefined,
        };
        usedPhones.add(active.normalized);
      }
    }
    setSelectedMap(next);
  };

  const handleClearSelection = () => {
    setSelectedMap({});
    setPrefixScanNotice(null);
  };

  const formattedTotalDevice =
    totalDeviceCount !== null
      ? totalDeviceCount.toLocaleString(locale === 'pt-BR' ? 'pt-BR' : 'en-US')
      : null;

  const isDigitsOnlySearch =
    !isPrefixMode && debouncedSearch.length >= 3 && /^[\d\s()+-]+$/.test(debouncedSearch);

  const prefixSuggestions = locale === 'pt-BR' ? PREFIX_SUGGESTIONS_PT : PREFIX_SUGGESTIONS_EN;

  const renderItem = ({ item }: { item: DeviceContactEntry }) => {
    const activePhone = getActivePhone(item);
    const alreadyExists = existingPhoneSet.has(activePhone.normalized);
    const selectedItem = selectedMap[item.id];
    const isSelected = Boolean(selectedItem);
    const hasMultiplePhones = item.phones.length > 1;

    const previewPrefix = selectedItem?.matchedPrefix ?? (activePrefix || undefined);
    const strippedPreview =
      mode === 'batch' && stripPrefixEnabled && previewPrefix
        ? stripContactPrefix(item.name, previewPrefix)
        : null;
    const showStrippedPreview = Boolean(strippedPreview && strippedPreview !== item.name);

    return (
      <Pressable
        onPress={() => (mode === 'single' ? handleSinglePress(item) : toggleBatchContact(item))}
        disabled={mode === 'batch' && alreadyExists}
        style={({ pressed }) => [
          styles.row,
          isSelected && styles.rowSelected,
          mode === 'batch' && alreadyExists && styles.rowDisabled,
          pressed && !(mode === 'batch' && alreadyExists) && styles.rowPressed,
        ]}
      >
        {mode === 'batch' ? (
          <View
            style={[
              styles.checkbox,
              isSelected && styles.checkboxChecked,
              alreadyExists && styles.checkboxDone,
            ]}
          >
            {alreadyExists ? (
              <CheckCircle2 size={15} color={colors.success} />
            ) : isSelected ? (
              <Check size={14} color={colors.textOnDark} strokeWidth={3} />
            ) : null}
          </View>
        ) : (
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>
              {item.name
                .split(/\s+/)
                .slice(0, 2)
                .map((p) => p[0]?.toUpperCase() ?? '')
                .join('') || 'C'}
            </Text>
          </View>
        )}

        <View style={styles.rowBody}>
          <View style={styles.nameLine}>
            <Text style={styles.contactName} numberOfLines={1}>
              {item.name}
            </Text>
            {alreadyExists ? (
              <View style={styles.savedPill}>
                <Text style={styles.savedPillText}>
                  {locale === 'pt-BR' ? 'Já cadastrado' : 'Already saved'}
                </Text>
              </View>
            ) : null}
          </View>

          {showStrippedPreview ? (
            <Text style={styles.strippedPreviewText} numberOfLines={1}>
              {locale === 'pt-BR' ? `Importará como: ${strippedPreview}` : `Imports as: ${strippedPreview}`}
            </Text>
          ) : null}

          <View style={styles.phoneLine}>
            <Phone size={12} color={colors.textMuted} />
            <Text style={styles.contactPhone}>{activePhone.formatted}</Text>
            {hasMultiplePhones ? (
              <Pressable
                onPress={() => handleCyclePhone(item)}
                hitSlop={6}
                style={styles.multiPhoneBadge}
              >
                <Text style={styles.multiPhoneText}>
                  +{item.phones.length - 1} {locale === 'pt-BR' ? 'núm.' : 'more'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Pressable>
    );
  };

  return (
    <View style={styles.root}>
      {/* Header */}
      <View
        style={[
          styles.header,
          Platform.OS === 'android' && {
            paddingTop: insets.top,
            height: 58 + insets.top,
          },
        ]}
      >
        <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
          <X size={20} color={colors.textPrimary} />
        </Pressable>
        <Text style={styles.headerTitle}>
          {mode === 'single'
            ? locale === 'pt-BR'
              ? 'Escolher Contato'
              : 'Pick Contact'
            : locale === 'pt-BR'
              ? 'Importar Contatos'
              : 'Import Contacts'}
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      {loadState === 'loading' ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={colors.brandPrimary} />
          <Text style={styles.centerSub}>
            {locale === 'pt-BR' ? 'Lendo agenda do celular...' : 'Reading device contacts...'}
          </Text>
        </View>
      ) : loadState === 'denied' ? (
        <View style={styles.centerBox}>
          <View style={styles.emptyIconCircle}>
            <BookUser size={26} color={colors.brandPrimary} />
          </View>
          <Text style={styles.emptyTitle}>
            {locale === 'pt-BR' ? 'Permissão de contatos negada' : 'Contacts permission denied'}
          </Text>
          <Text style={styles.centerSub}>
            {locale === 'pt-BR'
              ? 'Libere o acesso aos contatos para preencher nome e WhatsApp dos clientes sem digitar.'
              : 'Allow contacts access to quickly fill customer names and phone numbers.'}
          </Text>
          <View style={styles.centerActions}>
            {canAskAgain ? (
              <Button
                label={locale === 'pt-BR' ? 'Tentar novamente' : 'Try again'}
                fullWidth={false}
                onPress={handleRetryLoad}
              />
            ) : (
              <Button
                label={locale === 'pt-BR' ? 'Abrir Ajustes' : 'Open Settings'}
                fullWidth={false}
                icon={<Settings size={16} color={colors.textOnDark} />}
                onPress={() => void Linking.openSettings()}
              />
            )}
          </View>
        </View>
      ) : loadState === 'unsupported' ? (
        <View style={styles.centerBox}>
          <View style={styles.emptyIconCircle}>
            <BookUser size={26} color={colors.brandPrimary} />
          </View>
          <Text style={styles.emptyTitle}>
            {locale === 'pt-BR' ? 'Disponível no aplicativo móvel' : 'Available on mobile app'}
          </Text>
          <Text style={styles.centerSub}>
            {locale === 'pt-BR'
              ? 'A importação da agenda do celular funciona no app Android e iOS.'
              : 'Phone contact import is supported on Android and iOS devices.'}
          </Text>
        </View>
      ) : loadState === 'error' ? (
        <View style={styles.centerBox}>
          <Text style={styles.emptyTitle}>
            {locale === 'pt-BR' ? 'Erro ao ler agenda' : 'Unable to read contacts'}
          </Text>
          {errorDetail ? (
            <Text style={styles.centerSub} numberOfLines={3}>
              {errorDetail}
            </Text>
          ) : null}
          <View style={styles.errorActionsRow}>
            <Button
              label={locale === 'pt-BR' ? 'Tentar novamente' : 'Retry'}
              variant="secondary"
              fullWidth={false}
              onPress={handleRetryLoad}
            />
            <Button
              label={locale === 'pt-BR' ? 'Agenda do celular' : 'Device picker'}
              fullWidth={false}
              onPress={() => void handleOpenSystemPicker()}
            />
          </View>
        </View>
      ) : (
        <>
          {/* Search + Prefix Mode + Batch Action Toolbar */}
          <View style={styles.toolbar}>
            <View style={styles.searchWrapper}>
              {isPrefixMode ? (
                <Filter size={16} color={colors.brandPrimary} />
              ) : (
                <Search size={17} color={colors.textMuted} />
              )}
              <TextInput
                value={searchText}
                onChangeText={setSearchText}
                placeholder={
                  isPrefixMode
                    ? locale === 'pt-BR'
                      ? 'Prefixo do nome (ex: Cliente, Cli)...'
                      : 'Name prefix (e.g. Client)...'
                    : locale === 'pt-BR'
                      ? 'Buscar contato por nome...'
                      : 'Search contact by name...'
                }
                placeholderTextColor={colors.textMuted}
                style={styles.searchInput}
                autoCorrect={false}
              />
              {isSearching ? (
                <ActivityIndicator size="small" color={colors.brandPrimary} />
              ) : searchText.length > 0 ? (
                <Pressable onPress={() => setSearchText('')} hitSlop={8}>
                  <X size={16} color={colors.textMuted} />
                </Pressable>
              ) : null}
            </View>

            {/* Filter Mode Switcher (Batch mode) */}
            {mode === 'batch' ? (
              <View style={styles.modeRow}>
                <Pressable
                  onPress={() => setFilterMode('contains')}
                  style={[
                    styles.modePill,
                    filterMode === 'contains' && styles.modePillActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.modePillText,
                      filterMode === 'contains' && styles.modePillTextActive,
                    ]}
                  >
                    {locale === 'pt-BR' ? 'Busca livre' : 'Contains'}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setFilterMode('prefix')}
                  style={[
                    styles.modePill,
                    filterMode === 'prefix' && styles.modePillActive,
                  ]}
                >
                  <Filter
                    size={12}
                    color={filterMode === 'prefix' ? colors.brandPrimary : colors.textMuted}
                  />
                  <Text
                    style={[
                      styles.modePillText,
                      filterMode === 'prefix' && styles.modePillTextActive,
                    ]}
                  >
                    {locale === 'pt-BR' ? 'Por prefixo (Começa com)' : 'By prefix (Starts with)'}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {/* Prefix Mode Controls */}
            {isPrefixMode ? (
              !searchText.trim() ? (
                <View style={styles.suggestionRow}>
                  <Text style={styles.suggestionLabel}>
                    {locale === 'pt-BR' ? 'Sugestões:' : 'Quick:'}
                  </Text>
                  {prefixSuggestions.map((chip) => (
                    <Pressable
                      key={chip}
                      onPress={() => setSearchText(chip)}
                      style={styles.suggestionChip}
                    >
                      <Text style={styles.suggestionChipText}>{chip}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : activePrefix ? (
                <View style={styles.prefixCard}>
                  <View style={styles.prefixCardTop}>
                    {prefixScanning ? (
                      <View style={styles.prefixScanningRow}>
                        <ActivityIndicator size="small" color={colors.brandPrimary} />
                        <Text style={styles.prefixScanningText} numberOfLines={1}>
                          {locale === 'pt-BR'
                            ? `Buscando "${activePrefix}"... ${prefixScanProgress?.matchedUnique ?? 0} novos`
                            : `Scanning "${activePrefix}"... ${prefixScanProgress?.matchedUnique ?? 0} new`}
                        </Text>
                        <Pressable onPress={handleCancelPrefixScan} hitSlop={8}>
                          <Text style={styles.cancelScanText}>
                            {locale === 'pt-BR' ? 'Cancelar' : 'Cancel'}
                          </Text>
                        </Pressable>
                      </View>
                    ) : (
                      <Pressable
                        onPress={() => void handleSelectAllByPrefix()}
                        style={({ pressed }) => [
                          styles.prefixSelectBtn,
                          pressed && styles.prefixSelectBtnPressed,
                        ]}
                      >
                        <Sparkles size={14} color={colors.textOnDark} />
                        <Text style={styles.prefixSelectBtnText} numberOfLines={1}>
                          {locale === 'pt-BR'
                            ? `Selecionar todos que começam com "${activePrefix}"`
                            : `Select all starting with "${activePrefix}"`}
                        </Text>
                      </Pressable>
                    )}
                  </View>

                  <View style={styles.stripRow}>
                    <View style={styles.stripTextCol}>
                      <Text style={styles.stripLabel}>
                        {locale === 'pt-BR'
                          ? `Remover prefixo "${activePrefix}" ao cadastrar`
                          : `Strip "${activePrefix}" prefix on import`}
                      </Text>
                      {stripPreviewSample ? (
                        <Text style={styles.stripExample} numberOfLines={1}>
                          {`"${stripPreviewSample.before}" → "${stripPreviewSample.after}"`}
                        </Text>
                      ) : null}
                    </View>
                    <Switch
                      value={stripPrefixEnabled}
                      onValueChange={setStripPrefixEnabled}
                      trackColor={{ false: colors.borderStrong, true: colors.brandPrimary }}
                      thumbColor={colors.bgSurface}
                    />
                  </View>

                  {prefixScanNotice && prefixScanNotice.prefix === activePrefix ? (
                    <Text style={styles.prefixNoticeText}>{prefixScanNotice.text}</Text>
                  ) : null}
                </View>
              ) : null
            ) : null}

            <View style={styles.batchMetaRow}>
              <Text style={styles.batchCountText} numberOfLines={1}>
                {mode === 'batch'
                  ? formattedTotalDevice && !debouncedSearch
                    ? locale === 'pt-BR'
                      ? `${visibleContacts.length} de ${formattedTotalDevice} · ${selectableVisible.length} novos`
                      : `${visibleContacts.length} of ${formattedTotalDevice} · ${selectableVisible.length} new`
                    : `${selectableVisible.length} ${locale === 'pt-BR' ? 'novos na lista' : 'new shown'}`
                  : formattedTotalDevice && !debouncedSearch
                    ? locale === 'pt-BR'
                      ? `${formattedTotalDevice} contatos no aparelho`
                      : `${formattedTotalDevice} contacts on device`
                    : `${visibleContacts.length} ${locale === 'pt-BR' ? 'encontrados' : 'found'}`}
              </Text>
              <View style={styles.batchLinksRow}>
                {mode === 'batch' && selectedList.length > 0 ? (
                  <Pressable onPress={handleClearSelection} hitSlop={6}>
                    <Text style={styles.linkMuted}>
                      {locale === 'pt-BR' ? 'Limpar' : 'Clear'}
                    </Text>
                  </Pressable>
                ) : null}
                {mode === 'batch' && selectableVisible.length > 0 ? (
                  <Pressable onPress={handleSelectAllNew} hitSlop={6}>
                    <Text style={styles.linkPrimary}>
                      {locale === 'pt-BR' ? 'Selecionar visíveis' : 'Select shown'}
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable onPress={() => void handleOpenSystemPicker()} hitSlop={6}>
                  <Text style={styles.linkPrimary}>
                    {locale === 'pt-BR' ? 'Agenda nativa' : 'Native picker'}
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>

          <FlatList
            data={visibleContacts}
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            onEndReached={handleLoadMore}
            onEndReachedThreshold={0.4}
            initialNumToRender={20}
            maxToRenderPerBatch={20}
            windowSize={7}
            removeClippedSubviews={Platform.OS === 'android'}
            ListFooterComponent={
              isLoadingMore ? (
                <View style={styles.footerLoader}>
                  <ActivityIndicator size="small" color={colors.brandPrimary} />
                  <Text style={styles.footerLoaderText}>
                    {locale === 'pt-BR' ? 'Carregando mais contatos...' : 'Loading more contacts...'}
                  </Text>
                </View>
              ) : hasMore && visibleContacts.length > 0 ? (
                <Pressable onPress={handleLoadMore} style={styles.loadMoreBtn}>
                  <Text style={styles.loadMoreText}>
                    {locale === 'pt-BR' ? 'Carregar mais contatos' : 'Load more contacts'}
                  </Text>
                </Pressable>
              ) : undefined
            }
            ListEmptyComponent={
              isSearching ? (
                <View style={styles.centerBox}>
                  <ActivityIndicator size="small" color={colors.brandPrimary} />
                  <Text style={styles.centerSub}>
                    {locale === 'pt-BR' ? 'Buscando contatos...' : 'Searching contacts...'}
                  </Text>
                </View>
              ) : (
                <View style={styles.centerBox}>
                  <Text style={styles.emptyTitle}>
                    {locale === 'pt-BR' ? 'Nenhum contato encontrado' : 'No contacts found'}
                  </Text>
                  <Text style={styles.centerSub}>
                    {isPrefixMode && debouncedSearch
                      ? locale === 'pt-BR'
                        ? `Nenhum contato com telefone começa com "${debouncedSearch}". Tente um prefixo menor (ex: "Cli") ou use Busca livre.`
                        : `No phone contacts start with "${debouncedSearch}". Try a shorter prefix or switch to Contains.`
                      : isDigitsOnlySearch
                        ? locale === 'pt-BR'
                          ? 'A busca rápida filtra pelo nome salvo. Para localizar por telefone, use a Agenda nativa do celular.'
                          : 'Quick search filters by contact name. To search by phone number, use the native device picker.'
                        : locale === 'pt-BR'
                          ? 'Apenas contatos com nome e número de telefone válido são exibidos.'
                          : 'Only contacts with a name and valid phone number are displayed.'}
                  </Text>
                  <View style={styles.centerActions}>
                    <Button
                      label={locale === 'pt-BR' ? 'Abrir agenda nativa' : 'Open native picker'}
                      variant="secondary"
                      fullWidth={false}
                      icon={<BookUser size={16} color={colors.brandPrimary} />}
                      onPress={() => void handleOpenSystemPicker()}
                    />
                  </View>
                </View>
              )
            }
          />

          {mode === 'batch' ? (
            <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]}>
              <Button
                label={
                  selectedList.length === 0
                    ? locale === 'pt-BR'
                      ? 'Selecione contatos para importar'
                      : 'Select contacts to import'
                    : locale === 'pt-BR'
                      ? `Importar ${selectedList.length} ${selectedList.length === 1 ? 'contato' : 'contatos'}`
                      : `Import ${selectedList.length} ${selectedList.length === 1 ? 'contact' : 'contacts'}`
                }
                disabled={selectedList.length === 0 || prefixScanning}
                loading={batchImportMutation.isPending}
                onPress={() => batchImportMutation.mutate(selectedList)}
              />
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgCanvas,
  },
  header: {
    height: 58,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: fonts.headlineBold,
    fontSize: 17,
    color: colors.textPrimary,
  },
  headerSpacer: {
    width: 36,
  },
  toolbar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    gap: 10,
    backgroundColor: colors.bgCanvas,
  },
  searchWrapper: {
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radius.lg,
    paddingHorizontal: 14,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.bodyRegular,
    fontSize: 14,
    color: colors.textPrimary,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modePill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgSurface,
  },
  modePillActive: {
    borderColor: colors.brandPrimary,
    backgroundColor: colors.brandPrimarySoft,
  },
  modePillText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: colors.textSecondary,
  },
  modePillTextActive: {
    fontFamily: fonts.bodySemiBold,
    color: colors.brandPrimary,
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  suggestionLabel: {
    fontFamily: fonts.bodyMedium,
    fontSize: 11.5,
    color: colors.textMuted,
  },
  suggestionChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.brandPrimaryBorder,
    backgroundColor: colors.brandPrimarySoft,
  },
  suggestionChipText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 12,
    color: colors.brandPrimary,
  },
  prefixCard: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.brandPrimaryBorder,
    borderRadius: radius.lg,
    padding: 12,
    gap: 10,
  },
  prefixCardTop: {
    gap: 6,
  },
  prefixSelectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: colors.brandPrimary,
    borderRadius: radius.md,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  prefixSelectBtnPressed: {
    backgroundColor: colors.brandPrimaryPressed,
  },
  prefixSelectBtnText: {
    flexShrink: 1,
    fontFamily: fonts.bodySemiBold,
    fontSize: 12.5,
    color: colors.textOnDark,
  },
  prefixScanningRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  prefixScanningText: {
    flex: 1,
    fontFamily: fonts.bodyMedium,
    fontSize: 12.5,
    color: colors.textPrimary,
  },
  cancelScanText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 12,
    color: colors.danger,
  },
  stripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    paddingTop: 8,
  },
  stripTextCol: {
    flex: 1,
    gap: 2,
  },
  stripLabel: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12.5,
    color: colors.textPrimary,
  },
  stripExample: {
    fontFamily: fonts.bodyRegular,
    fontSize: 11.5,
    color: colors.textSecondary,
  },
  prefixNoticeText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 11.5,
    color: colors.successDark,
    backgroundColor: colors.successSoft,
    borderWidth: 1,
    borderColor: colors.successBorder,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  batchMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 2,
  },
  batchCountText: {
    flex: 1,
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: colors.textSecondary,
  },
  batchLinksRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  linkPrimary: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 12.5,
    color: colors.brandPrimary,
  },
  linkMuted: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12.5,
    color: colors.textMuted,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: 24,
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radius.lg,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  rowSelected: {
    borderColor: colors.brandPrimary,
    backgroundColor: colors.brandPrimarySoft,
  },
  rowDisabled: {
    opacity: 0.65,
  },
  rowPressed: {
    borderColor: colors.brandPrimary,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontFamily: fonts.bodyBold,
    fontSize: 13,
    color: colors.brandPrimary,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bgSurface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    borderColor: colors.brandPrimary,
    backgroundColor: colors.brandPrimary,
  },
  checkboxDone: {
    borderColor: colors.successBorder,
    backgroundColor: colors.successSoft,
  },
  rowBody: {
    flex: 1,
    gap: 3,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  contactName: {
    flex: 1,
    fontFamily: fonts.bodySemiBold,
    fontSize: 14,
    color: colors.textPrimary,
  },
  strippedPreviewText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 11.5,
    color: colors.brandPrimary,
  },
  savedPill: {
    backgroundColor: colors.successSoft,
    borderWidth: 1,
    borderColor: colors.successBorder,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  savedPillText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 10.5,
    color: colors.successDark,
  },
  phoneLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  contactPhone: {
    fontFamily: fonts.monoMedium,
    fontSize: 12,
    color: colors.textSecondary,
  },
  multiPhoneBadge: {
    backgroundColor: colors.bgSubtle,
    borderRadius: radius.sm,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  multiPhoneText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 10.5,
    color: colors.brandPrimary,
  },
  footerLoader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 16,
  },
  footerLoaderText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12.5,
    color: colors.textSecondary,
  },
  loadMoreBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    marginTop: 4,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgSurface,
  },
  loadMoreText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 13,
    color: colors.brandPrimary,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 56,
    paddingHorizontal: 28,
    gap: 10,
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontFamily: fonts.headlineSemiBold,
    fontSize: 16,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  centerSub: {
    fontFamily: fonts.bodyRegular,
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  centerActions: {
    marginTop: 8,
  },
  errorActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 8,
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    backgroundColor: colors.bgSurface,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
});
