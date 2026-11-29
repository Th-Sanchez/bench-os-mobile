import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { BookUser, Map as MapIcon, MapPin, MessageCircle, Search, UserPlus, Users, X } from 'lucide-react-native';
import { customersApi } from '@/api/endpoints';
import { useAuth } from '@/auth/AuthProvider';
import { CustomerFormModal } from '@/components/customers/CustomerFormModal';
import { CustomerOriginsPanel } from '@/components/customers/CustomerOriginsPanel';
import { PhoneContactsModal } from '@/components/customers/PhoneContactsModal';
import { Button } from '@/components/ui/Button';
import { useSubscriptionAccess } from '@/hooks/useSubscriptionAccess';
import { useI18n } from '@/i18n/I18nProvider';
import { colors, fonts, radius, spacing } from '@/theme/tokens';
import type { CustomerResponse } from '@/types/api';
import { formatCustomerShortLocation } from '@/utils/address';

type CustomerFilter = 'ALL' | 'WITH_NOTES' | 'RECENT';
type CustomersViewMode = 'LIST' | 'ORIGINS';

function getInitials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'CL'
  );
}

function buildWhatsappUrl(normalizedPhone: string): string {
  const digits = normalizedPhone.replace(/\D/g, '');
  const full =
    (digits.length === 10 || digits.length === 11) && !digits.startsWith('55')
      ? `55${digits}`
      : digits;
  return `https://wa.me/${full}`;
}

export default function CustomersScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const { isReadOnly } = useSubscriptionAccess();
  const { t, locale, formatPhone } = useI18n();

  const [viewMode, setViewMode] = useState<CustomersViewMode>('LIST');
  const [searchText, setSearchText] = useState('');
  const [filter, setFilter] = useState<CustomerFilter>('ALL');
  const [modalVisible, setModalVisible] = useState(false);
  const [importModalVisible, setImportModalVisible] = useState(false);

  const trimmedQuery = searchText.trim();

  const customersQuery = useQuery({
    queryKey: ['customers', trimmedQuery],
    queryFn: () => customersApi.search(trimmedQuery || undefined),
  });

  const allCustomers = useMemo(
    () => customersQuery.data ?? [],
    [customersQuery.data]
  );

  // Full unfiltered list used for accurate deduplication in the phone contacts importer
  const allCustomersForDedupQuery = useQuery({
    queryKey: ['customers', ''],
    queryFn: () => customersApi.search(undefined),
    enabled: importModalVisible,
  });

  const existingPhones = useMemo(
    () => (allCustomersForDedupQuery.data ?? allCustomers).map((c) => c.phone),
    [allCustomersForDedupQuery.data, allCustomers]
  );

  const displayedCustomers = useMemo(() => {
    if (filter === 'WITH_NOTES') {
      return allCustomers.filter((c) => Boolean(c.notes && c.notes.trim().length > 0));
    }
    if (filter === 'RECENT') {
      return [...allCustomers].sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
      );
    }
    return allCustomers;
  }, [allCustomers, filter]);

  const openCreateModal = () => {
    setModalVisible(true);
  };

  const openCustomerDetail = (customer: CustomerResponse) => {
    router.push({
      pathname: '/customers/[customerId]',
      params: { customerId: customer.id },
    });
  };

  const handleOpenNewOrder = (customer: CustomerResponse) => {
    router.push({
      pathname: '/orders/new',
      params: {
        customerId: customer.id,
        customerName: customer.name,
        customerPhone: customer.phone,
      },
    });
  };

  const renderCustomer = ({ item }: { item: CustomerResponse }) => {
    const hasNotes = Boolean(item.notes && item.notes.trim().length > 0);
    const shortLocation = formatCustomerShortLocation(item);

    return (
      <Pressable
        onPress={() => openCustomerDetail(item)}
        style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
      >
        <View style={styles.cardLeft}>
          <View style={styles.initialsCircle}>
            <Text style={styles.initialsText}>{getInitials(item.name)}</Text>
          </View>
          <View style={styles.infoCol}>
            <Text style={styles.customerName} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={styles.customerPhone}>{formatPhone(item.phone)}</Text>
            {shortLocation ? (
              <View style={styles.noteRow}>
                <MapPin size={11} color={colors.brandPrimary} />
                <Text style={styles.noteText} numberOfLines={1}>
                  {shortLocation}
                </Text>
              </View>
            ) : hasNotes ? (
              <View style={styles.noteRow}>
                <View style={styles.noteDot} />
                <Text style={styles.noteText} numberOfLines={1}>
                  {item.notes}
                </Text>
              </View>
            ) : (
              <Text style={styles.noNotesText}>
                {locale === 'pt-BR' ? 'Sem bairro/observações' : 'No address/notes'}
              </Text>
            )}
          </View>
        </View>

        <View style={styles.actionsRow}>
          <Pressable
            onPress={() => void Linking.openURL(buildWhatsappUrl(item.phone))}
            style={({ pressed }) => [styles.whatsappBtn, pressed && styles.btnPressed]}
            accessibilityLabel={`WhatsApp ${item.name}`}
          >
            <MessageCircle size={17} color={colors.successDark} strokeWidth={2.2} />
          </Pressable>
          <Pressable
            disabled={isReadOnly}
            onPress={() => handleOpenNewOrder(item)}
            style={({ pressed }) => [
              styles.newOrderBtn,
              pressed && !isReadOnly && styles.newOrderBtnPressed,
              isReadOnly && { opacity: 0.42 },
            ]}
            accessibilityState={{ disabled: isReadOnly }}
          >
            <Text style={styles.newOrderText}>+ OS</Text>
          </Pressable>
        </View>
      </Pressable>
    );
  };

  const shopName = session?.tenant.name ?? 'BenchOS';

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      {/* Pinned Top Header + View Mode Tabs */}
      <View style={styles.pinnedHeader}>
        <View style={styles.titleRow}>
          <View>
            <Text style={styles.shopOverline}>{shopName.toUpperCase()}</Text>
            <Text style={styles.screenTitle}>{t.tabs.customers}</Text>
          </View>
          <View style={styles.headerRightGroup}>
            {Platform.OS !== 'web' ? (
              <Pressable
                disabled={isReadOnly}
                onPress={() => setImportModalVisible(true)}
                style={({ pressed }) => [
                  styles.importBadgeBtn,
                  pressed && !isReadOnly && styles.btnPressed,
                  isReadOnly && { opacity: 0.42 },
                ]}
                accessibilityState={{ disabled: isReadOnly }}
              >
                <BookUser size={14} color={colors.brandPrimary} strokeWidth={2.2} />
                <Text style={styles.importBadgeText}>
                  {locale === 'pt-BR' ? 'Agenda' : 'Contacts'}
                </Text>
              </Pressable>
            ) : null}
            <View style={styles.countBadge}>
              <View style={styles.countDot} />
              <Text style={styles.countText}>
                {allCustomers.length} {locale === 'pt-BR' ? 'ativos' : 'active'}
              </Text>
            </View>
          </View>
        </View>

        {/* Segmented Switcher: Lista | Mapa & Bairros */}
        <View style={styles.segmentRow}>
          <Pressable
            onPress={() => setViewMode('LIST')}
            style={[styles.segmentBtn, viewMode === 'LIST' && styles.segmentBtnActive]}
          >
            <Users
              size={14}
              color={viewMode === 'LIST' ? colors.brandPrimary : colors.textMuted}
            />
            <Text
              style={[
                styles.segmentText,
                viewMode === 'LIST' && styles.segmentTextActive,
              ]}
            >
              {locale === 'pt-BR' ? 'Lista' : 'List'}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setViewMode('ORIGINS')}
            style={[styles.segmentBtn, viewMode === 'ORIGINS' && styles.segmentBtnActive]}
          >
            <MapIcon
              size={14}
              color={viewMode === 'ORIGINS' ? colors.brandPrimary : colors.textMuted}
            />
            <Text
              style={[
                styles.segmentText,
                viewMode === 'ORIGINS' && styles.segmentTextActive,
              ]}
            >
              {locale === 'pt-BR' ? 'Mapa & Bairros' : 'Map & Areas'}
            </Text>
          </Pressable>
        </View>
      </View>

      {viewMode === 'ORIGINS' ? (
        <CustomerOriginsPanel />
      ) : (
        <FlatList
          data={displayedCustomers}
          keyExtractor={(item) => item.id}
          renderItem={renderCustomer}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={customersQuery.isRefetching}
              onRefresh={() => {
                void customersQuery.refetch();
              }}
              tintColor={colors.brandPrimary}
            />
          }
          ListHeaderComponent={
            <View style={styles.headerBlock}>
              {/* Search Bar */}
              <View style={styles.searchWrapper}>
                <Search size={17} color={colors.textMuted} />
                <TextInput
                  value={searchText}
                  onChangeText={setSearchText}
                  placeholder={
                    locale === 'pt-BR'
                      ? 'Buscar por nome, telefone ou bairro...'
                      : 'Search by name, phone or area...'
                  }
                  placeholderTextColor={colors.textMuted}
                  style={styles.searchInput}
                  autoCorrect={false}
                />
                {searchText.length > 0 ? (
                  <Pressable onPress={() => setSearchText('')} hitSlop={8}>
                    <X size={16} color={colors.textMuted} />
                  </Pressable>
                ) : null}
              </View>

              {/* Quick Filter Pills */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}
              >
                {(
                  [
                    { key: 'ALL', label: locale === 'pt-BR' ? 'Todos' : 'All' },
                    { key: 'RECENT', label: locale === 'pt-BR' ? 'Recentes' : 'Recent' },
                    { key: 'WITH_NOTES', label: locale === 'pt-BR' ? 'Com obs.' : 'With notes' },
                  ] as const
                ).map((chip) => {
                  const active = filter === chip.key;
                  return (
                    <Pressable
                      key={chip.key}
                      onPress={() => setFilter(chip.key)}
                      style={[styles.filterPill, active && styles.filterPillActive]}
                    >
                      <Text style={[styles.filterText, active && styles.filterTextActive]}>
                        {chip.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          }
          ListEmptyComponent={
            customersQuery.isLoading ? (
              <View style={styles.centerBox}>
                <ActivityIndicator size="large" color={colors.brandPrimary} />
                <Text style={styles.centerSub}>{t.common.loading}</Text>
              </View>
            ) : customersQuery.isError ? (
              <View style={styles.centerBox}>
                <Text style={styles.errorTitle}>
                  {locale === 'pt-BR'
                    ? 'Não foi possível carregar os clientes'
                    : 'Unable to load customers'}
                </Text>
                <Button
                  label={t.common.retry}
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => void customersQuery.refetch()}
                />
              </View>
            ) : (
              <View style={styles.centerBox}>
                <View style={styles.emptyIconCircle}>
                  <Users size={24} color={colors.brandPrimary} />
                </View>
                <Text style={styles.emptyTitle}>
                  {trimmedQuery
                    ? locale === 'pt-BR'
                      ? 'Nenhum cliente encontrado'
                      : 'No customers found'
                    : locale === 'pt-BR'
                      ? 'Nenhum cliente cadastrado ainda'
                      : 'No customers yet'}
                </Text>
                <Text style={styles.centerSub}>
                  {locale === 'pt-BR'
                    ? 'Toque em "+ Novo Cliente" para cadastrar ou importe direto da agenda do celular.'
                    : 'Tap "+ New Customer" to register or import directly from your phone contacts.'}
                </Text>
                {!trimmedQuery && Platform.OS !== 'web' ? (
                  <Button
                    label={locale === 'pt-BR' ? 'Importar da Agenda' : 'Import Contacts'}
                    variant="secondary"
                    fullWidth={false}
                    disabled={isReadOnly}
                    icon={<BookUser size={16} color={colors.brandPrimary} />}
                    onPress={() => setImportModalVisible(true)}
                  />
                ) : null}
              </View>
            )
          }
        />
      )}

      {/* Floating Action Button: + Novo Cliente (List view) */}
      {viewMode === 'LIST' ? (
        <Pressable
          disabled={isReadOnly}
          onPress={openCreateModal}
          style={({ pressed }) => [
            styles.fab,
            pressed && !isReadOnly && styles.fabPressed,
            isReadOnly && { opacity: 0.42 },
          ]}
          accessibilityState={{ disabled: isReadOnly }}
        >
          <UserPlus size={17} color={colors.textOnDark} strokeWidth={2.3} />
          <Text style={styles.fabText}>
            {locale === 'pt-BR' ? '+ Novo Cliente' : '+ New Customer'}
          </Text>
        </Pressable>
      ) : null}

      <CustomerFormModal
        visible={modalVisible}
        customer={null}
        onClose={() => setModalVisible(false)}
      />

      <PhoneContactsModal
        visible={importModalVisible}
        mode="batch"
        existingPhones={existingPhones}
        onClose={() => setImportModalVisible(false)}
        onBatchImported={({ importedCount, duplicatesSkipped }) => {
          const msg =
            locale === 'pt-BR'
              ? duplicatesSkipped > 0
                ? `${importedCount} ${importedCount === 1 ? 'cliente importado' : 'clientes importados'} (${duplicatesSkipped} já cadastrados ignorados).`
                : `${importedCount} ${importedCount === 1 ? 'cliente importado' : 'clientes importados'} com sucesso!`
              : duplicatesSkipped > 0
                ? `${importedCount} imported (${duplicatesSkipped} duplicates skipped).`
                : `${importedCount} customers imported successfully!`;
          Alert.alert(
            locale === 'pt-BR' ? 'Importação concluída' : 'Import completed',
            msg
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.bgCanvas,
  },
  pinnedHeader: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    gap: 12,
    backgroundColor: colors.bgCanvas,
  },
  segmentRow: {
    flexDirection: 'row',
    backgroundColor: colors.bgSubtle,
    borderRadius: radius.lg,
    padding: 3,
    gap: 4,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: radius.md,
  },
  segmentBtnActive: {
    backgroundColor: colors.bgSurface,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
  },
  segmentText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12.5,
    color: colors.textMuted,
  },
  segmentTextActive: {
    fontFamily: fonts.bodySemiBold,
    color: colors.textPrimary,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: 96,
    gap: 10,
  },
  headerBlock: {
    gap: 12,
    marginBottom: 4,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  shopOverline: {
    fontFamily: fonts.monoBold,
    fontSize: 10.5,
    letterSpacing: 1,
    color: colors.textMuted,
  },
  screenTitle: {
    fontFamily: fonts.headlineBold,
    fontSize: 24,
    letterSpacing: -0.5,
    color: colors.textPrimary,
  },
  headerRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  importBadgeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.brandPrimaryBorder,
    borderRadius: radius.pill,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  importBadgeText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 12,
    color: colors.brandPrimary,
  },
  countBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.brandPrimarySoft,
    borderWidth: 1,
    borderColor: colors.brandPrimaryBorder,
    borderRadius: radius.pill,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  countDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.brandPrimary,
  },
  countText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: colors.brandPrimaryPressed,
  },
  searchWrapper: {
    height: 48,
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
  filterRow: {
    gap: 8,
    paddingVertical: 2,
  },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radius.md,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  filterPillActive: {
    backgroundColor: colors.darkPillBg,
    borderColor: colors.darkPillBg,
  },
  filterText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: colors.textSecondary,
  },
  filterTextActive: {
    fontFamily: fonts.bodySemiBold,
    color: colors.textOnDark,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radius.xl,
    padding: 14,
  },
  cardPressed: {
    borderColor: colors.brandPrimary,
    backgroundColor: '#FCFDFF',
  },
  cardLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  initialsCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initialsText: {
    fontFamily: fonts.bodyBold,
    fontSize: 14,
    color: colors.brandPrimary,
  },
  infoCol: {
    flex: 1,
    gap: 2,
  },
  customerName: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 14.5,
    color: colors.textPrimary,
  },
  customerPhone: {
    fontFamily: fonts.monoMedium,
    fontSize: 12,
    color: colors.textSecondary,
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  noteDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.success,
  },
  noteText: {
    fontFamily: fonts.bodyRegular,
    fontSize: 11.5,
    color: colors.successDark,
    flex: 1,
  },
  noNotesText: {
    fontFamily: fonts.bodyRegular,
    fontSize: 11.5,
    color: colors.textMuted,
    marginTop: 2,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  whatsappBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: colors.successSoft,
    borderWidth: 1,
    borderColor: colors.successBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newOrderBtn: {
    height: 36,
    paddingHorizontal: 11,
    borderRadius: radius.md,
    backgroundColor: colors.brandPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newOrderBtnPressed: {
    backgroundColor: colors.brandPrimaryPressed,
  },
  btnPressed: {
    opacity: 0.75,
  },
  newOrderText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 12,
    color: colors.textOnDark,
  },
  centerBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 24,
    gap: 10,
  },
  emptyIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontFamily: fonts.headlineSemiBold,
    fontSize: 16,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  errorTitle: {
    fontFamily: fonts.headlineSemiBold,
    fontSize: 16,
    color: colors.dangerDark,
    textAlign: 'center',
  },
  centerSub: {
    fontFamily: fonts.bodyRegular,
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  fab: {
    position: 'absolute',
    right: 16,
    bottom: 18,
    height: 50,
    paddingHorizontal: 20,
    borderRadius: radius.pill,
    backgroundColor: colors.brandPrimary,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    shadowColor: colors.brandPrimary,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 6,
  },
  fabPressed: {
    backgroundColor: colors.brandPrimaryPressed,
  },
  fabText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 14.5,
    color: colors.textOnDark,
  },
});
