import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BookUser, FileText, MapPin, Phone, StickyNote, Trash2, User, X } from 'lucide-react-native';
import { customersApi } from '@/api/endpoints';
import { ApiError } from '@/api/http';
import { useAuth } from '@/auth/AuthProvider';
import { PhoneContactsModal } from '@/components/customers/PhoneContactsModal';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { useKeyboardVisible } from '@/hooks/useKeyboardVisible';
import { useI18n } from '@/i18n/I18nProvider';
import { captureHandledException } from '@/observability/sentry';
import { colors, fonts, radius, spacing } from '@/theme/tokens';
import type { CustomerResponse } from '@/types/api';
import { lookupViaCep, maskCepBR } from '@/utils/address';
import { maskCpfCnpj, maskPhoneBR, unmaskCpfCnpj, unmaskDigits } from '@/utils/masks';
import { pickSingleDeviceContact } from '@/utils/phoneContacts';

interface CustomerFormModalProps {
  visible: boolean;
  customer?: CustomerResponse | null;
  onClose: () => void;
  onSaved?: (customer: CustomerResponse) => void;
}

export function CustomerFormModal({
  visible,
  customer,
  onClose,
  onSaved,
}: CustomerFormModalProps) {
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      {visible ? (
        <CustomerFormBody
          key={customer?.id ?? 'new'}
          customer={customer}
          onClose={onClose}
          onSaved={onSaved}
        />
      ) : null}
    </Modal>
  );
}

function CustomerFormBody({
  customer,
  onClose,
  onSaved,
}: Omit<CustomerFormModalProps, 'visible'>) {
  const { session } = useAuth();
  const { locale } = useI18n();
  const insets = useSafeAreaInsets();
  const isKeyboardVisible = useKeyboardVisible();
  const queryClient = useQueryClient();

  const isEditing = Boolean(customer);
  const canDelete =
    isEditing &&
    (session?.user.role === 'OWNER' || session?.user.role === 'ATTENDANT');

  const [name, setName] = useState(customer?.name ?? '');
  const [phone, setPhone] = useState(customer ? maskPhoneBR(customer.phone) : '');
  const [document, setDocument] = useState(
    customer?.document ? maskCpfCnpj(customer.document) : ''
  );
  const [zipCode, setZipCode] = useState(customer?.zipCode ? maskCepBR(customer.zipCode) : '');
  const [street, setStreet] = useState(customer?.street ?? '');
  const [streetNumber, setStreetNumber] = useState(customer?.streetNumber ?? '');
  const [addressComplement, setAddressComplement] = useState(customer?.addressComplement ?? '');
  const [neighborhood, setNeighborhood] = useState(customer?.neighborhood ?? '');
  const [city, setCity] = useState(customer?.city ?? '');
  const [stateUf, setStateUf] = useState(customer?.state ?? '');
  const [lookingUpCep, setLookingUpCep] = useState(false);
  const [notes, setNotes] = useState(customer?.notes ?? '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [contactsPickerOpen, setContactsPickerOpen] = useState(false);
  const [pickingContact, setPickingContact] = useState(false);

  const handleImportFromPhoneContacts = async () => {
    if (pickingContact) return;
    setPickingContact(true);
    try {
      const res = await pickSingleDeviceContact();
      if (res.status === 'cancelled') {
        return;
      }
      if (res.status === 'unsupported') {
        setContactsPickerOpen(true);
        return;
      }
      if (res.status === 'denied') {
        Alert.alert(
          locale === 'pt-BR' ? 'Permissão de contatos negada' : 'Contacts permission denied',
          locale === 'pt-BR'
            ? 'Libere o acesso aos contatos nos Ajustes para importar nome e telefone do cliente.'
            : 'Allow contacts access in Settings to import customer name and phone.',
          res.canAskAgain
            ? [{ text: 'OK' }]
            : [
                { text: locale === 'pt-BR' ? 'Cancelar' : 'Cancel', style: 'cancel' },
                {
                  text: locale === 'pt-BR' ? 'Abrir Ajustes' : 'Open Settings',
                  onPress: () => void Linking.openSettings(),
                },
              ]
        );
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
      if (entry.phones.length === 1) {
        setErrorMsg(null);
        setName(entry.name);
        setPhone(maskPhoneBR(entry.phones[0].normalized));
        return;
      }

      Alert.alert(
        entry.name,
        locale === 'pt-BR' ? 'Escolha qual telefone usar:' : 'Choose a phone number:',
        [
          ...entry.phones.map((p) => ({
            text: p.label ? `${p.formatted} (${p.label})` : p.formatted,
            onPress: () => {
              setErrorMsg(null);
              setName(entry.name);
              setPhone(maskPhoneBR(p.normalized));
            },
          })),
          { text: locale === 'pt-BR' ? 'Cancelar' : 'Cancel', style: 'cancel' },
        ]
      );
    } catch (err) {
      captureHandledException(
        err,
        { feature: 'phone_contacts', stage: 'customer_form_picker' }
      );
      setContactsPickerOpen(true);
    } finally {
      setPickingContact(false);
    }
  };

  const handleCepChange = async (rawVal: string) => {
    const masked = maskCepBR(rawVal);
    setZipCode(masked);
    const digits = unmaskDigits(masked);
    if (digits.length === 8) {
      setLookingUpCep(true);
      const res = await lookupViaCep(digits);
      setLookingUpCep(false);
      if (res) {
        if (res.street) setStreet(res.street);
        if (res.neighborhood) setNeighborhood(res.neighborhood);
        if (res.city) setCity(res.city);
        if (res.state) setStateUf(res.state);
      }
    }
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: name.trim(),
        phone: unmaskDigits(phone),
        document: unmaskCpfCnpj(document) || undefined,
        notes: notes.trim() || undefined,
        zipCode: unmaskDigits(zipCode) || undefined,
        street: street.trim() || undefined,
        streetNumber: streetNumber.trim() || undefined,
        addressComplement: addressComplement.trim() || undefined,
        neighborhood: neighborhood.trim() || undefined,
        city: city.trim() || undefined,
        state: stateUf.trim().toUpperCase().slice(0, 2) || undefined,
      };
      return customer
        ? customersApi.update(customer.id, payload)
        : customersApi.create(payload);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
      void queryClient.invalidateQueries({ queryKey: ['customer', saved.id] });
      onSaved?.(saved);
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg(
          locale === 'pt-BR'
            ? 'Erro ao salvar cliente. Tente novamente.'
            : 'Failed to save customer.'
        );
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => customersApi.remove(customer!.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
      onClose();
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to delete customer');
    },
  });

  const handleSave = () => {
    setErrorMsg(null);
    const phoneDigits = unmaskDigits(phone);
    if (!name.trim() || !phoneDigits) {
      setErrorMsg(
        locale === 'pt-BR'
          ? 'Nome e telefone são obrigatórios.'
          : 'Name and phone are required.'
      );
      return;
    }
    if (phoneDigits.length < 8) {
      setErrorMsg(
        locale === 'pt-BR'
          ? 'Informe um telefone válido com DDD.'
          : 'Please enter a valid phone number.'
      );
      return;
    }
    saveMutation.mutate();
  };

  const handleDeleteConfirm = () => {
    Alert.alert(
      locale === 'pt-BR' ? 'Remover cliente?' : 'Remove customer?',
      locale === 'pt-BR'
        ? 'O cliente será ocultado das buscas, mas o histórico de OS antigas será preservado.'
        : 'The customer will be hidden from search, while past service orders remain preserved.',
      [
        { text: locale === 'pt-BR' ? 'Cancelar' : 'Cancel', style: 'cancel' },
        {
          text: locale === 'pt-BR' ? 'Remover' : 'Remove',
          style: 'destructive',
          onPress: () => deleteMutation.mutate(),
        },
      ]
    );
  };

  return (
    <KeyboardAvoidingView style={styles.root} behavior="padding">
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
          {isEditing
            ? locale === 'pt-BR'
              ? 'Editar Cliente'
              : 'Edit Customer'
            : locale === 'pt-BR'
              ? 'Novo Cliente'
              : 'New Customer'}
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        showsVerticalScrollIndicator={false}
      >
        {errorMsg ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {!isEditing && Platform.OS !== 'web' ? (
          <Button
            label={locale === 'pt-BR' ? 'Importar da agenda do celular' : 'Import from phone contacts'}
            variant="secondary"
            loading={pickingContact}
            onPress={() => void handleImportFromPhoneContacts()}
            icon={<BookUser size={16} color={colors.brandPrimary} />}
          />
        ) : null}

        <TextField
          label={locale === 'pt-BR' ? 'Nome completo *' : 'Full name *'}
          placeholder="Ex: Maria Silva"
          value={name}
          onChangeText={setName}
          autoCapitalize="words"
          leftIcon={<User size={16} color={colors.textMuted} />}
        />

        <TextField
          label={locale === 'pt-BR' ? 'Telefone / WhatsApp *' : 'Phone / WhatsApp *'}
          placeholder="(11) 98888-1234"
          value={phone}
          onChangeText={(val) => setPhone(maskPhoneBR(val))}
          keyboardType="phone-pad"
          maxLength={15}
          mono
          leftIcon={<Phone size={16} color={colors.textMuted} />}
        />

        <TextField
          label={locale === 'pt-BR' ? 'CPF / CNPJ (opcional)' : 'Document / Tax ID (optional)'}
          placeholder="000.000.000-00 ou 00.000.000/0001-00"
          value={document}
          onChangeText={(val) => setDocument(maskCpfCnpj(val))}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={18}
          mono
          leftIcon={<FileText size={16} color={colors.textMuted} />}
        />

        {/* Optional Address Section */}
        <View style={styles.addressCard}>
          <View style={styles.addressHeader}>
            <View style={styles.addressTitleRow}>
              <MapPin size={14} color={colors.brandPrimary} />
              <Text style={styles.addressTitle}>
                {locale === 'pt-BR'
                  ? 'ENDEREÇO / BAIRRO (OPCIONAL)'
                  : 'ADDRESS / ORIGIN (OPTIONAL)'}
              </Text>
            </View>
            {lookingUpCep ? <ActivityIndicator size="small" color={colors.brandPrimary} /> : null}
          </View>

          <View style={styles.addressRow}>
            <View style={{ flex: 4 }}>
              <TextField
                label="CEP"
                placeholder="00000-000"
                value={zipCode}
                onChangeText={(val) => void handleCepChange(val)}
                keyboardType="number-pad"
                maxLength={9}
                mono
              />
            </View>
            <View style={{ flex: 6 }}>
              <TextField
                label={locale === 'pt-BR' ? 'Bairro' : 'Neighborhood'}
                placeholder={locale === 'pt-BR' ? 'Ex: Centro, Moema' : 'Neighborhood'}
                value={neighborhood}
                onChangeText={setNeighborhood}
                autoCapitalize="words"
                maxLength={100}
              />
            </View>
          </View>

          <View style={styles.addressRow}>
            <View style={{ flex: 7 }}>
              <TextField
                label={locale === 'pt-BR' ? 'Rua / Avenida' : 'Street'}
                placeholder={locale === 'pt-BR' ? 'Rua das Flores' : 'Street name'}
                value={street}
                onChangeText={setStreet}
                autoCapitalize="words"
                maxLength={160}
              />
            </View>
            <View style={{ flex: 3 }}>
              <TextField
                label={locale === 'pt-BR' ? 'Nº' : 'No.'}
                placeholder="123"
                value={streetNumber}
                onChangeText={setStreetNumber}
                maxLength={24}
                mono
              />
            </View>
          </View>

          <TextField
            label={locale === 'pt-BR' ? 'Complemento (opcional)' : 'Complement / Apt (optional)'}
            placeholder={
              locale === 'pt-BR' ? 'Ex: Apto 42, Bloco B, Fundos...' : 'e.g. Apt 4B, Suite 200...'
            }
            value={addressComplement}
            onChangeText={setAddressComplement}
            autoCapitalize="sentences"
            maxLength={120}
          />

          <View style={styles.addressRow}>
            <View style={{ flex: 7 }}>
              <TextField
                label={locale === 'pt-BR' ? 'Cidade' : 'City'}
                placeholder="São Paulo"
                value={city}
                onChangeText={setCity}
                autoCapitalize="words"
                maxLength={100}
              />
            </View>
            <View style={{ flex: 3 }}>
              <TextField
                label="UF"
                placeholder="SP"
                value={stateUf}
                onChangeText={(val) =>
                  setStateUf(val.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2))
                }
                autoCapitalize="characters"
                maxLength={2}
                mono
              />
            </View>
          </View>
        </View>

        <TextField
          label={locale === 'pt-BR' ? 'Observações (opcional)' : 'Notes (optional)'}
          placeholder={
            locale === 'pt-BR'
              ? 'Ex: Prefere contato por WhatsApp'
              : 'e.g. Prefers WhatsApp messages'
          }
          value={notes}
          onChangeText={setNotes}
          multiline
          numberOfLines={3}
          style={styles.notesInput}
          leftIcon={<StickyNote size={16} color={colors.textMuted} />}
        />

        {canDelete ? (
          <Button
            label={locale === 'pt-BR' ? 'Remover cliente' : 'Remove customer'}
            variant="dangerOutline"
            onPress={handleDeleteConfirm}
            loading={deleteMutation.isPending}
            icon={<Trash2 size={16} color={colors.danger} />}
            style={styles.deleteBtn}
          />
        ) : null}
      </ScrollView>

      <View
        style={[
          styles.footer,
          { paddingBottom: isKeyboardVisible ? spacing.md : Math.max(insets.bottom, spacing.lg) },
        ]}
      >
          <Button
            label={
              isEditing
                ? locale === 'pt-BR'
                  ? 'Salvar alterações'
                  : 'Save changes'
                : locale === 'pt-BR'
                  ? 'Cadastrar cliente'
                  : 'Create customer'
            }
            onPress={handleSave}
            loading={saveMutation.isPending}
          />
        </View>

      <PhoneContactsModal
        visible={contactsPickerOpen}
        mode="single"
        onClose={() => setContactsPickerOpen(false)}
        onSelectSingle={(picked) => {
          setErrorMsg(null);
          setName(picked.name);
          setPhone(maskPhoneBR(picked.phone));
        }}
      />
    </KeyboardAvoidingView>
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
  body: {
    padding: spacing.lg,
    gap: 16,
  },
  errorBanner: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radius.md,
    padding: 12,
  },
  errorText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12.5,
    color: colors.dangerDark,
  },
  notesInput: {
    minHeight: 72,
    textAlignVertical: 'top',
  },
  deleteBtn: {
    marginTop: 8,
  },
  footer: {
    padding: spacing.lg,
    backgroundColor: colors.bgSurface,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  addressCard: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radius.lg,
    padding: 12,
    gap: 12,
  },
  addressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  addressTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  addressTitle: {
    fontFamily: fonts.monoBold,
    fontSize: 10.5,
    letterSpacing: 0.5,
    color: colors.textSecondary,
  },
  addressRow: {
    flexDirection: 'row',
    gap: 10,
  },
});
