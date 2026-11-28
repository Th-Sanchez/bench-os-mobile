import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react-native';
import { billingApi } from '@/api/endpoints';
import { useAuth } from '@/auth/AuthProvider';
import { useI18n } from '@/i18n/I18nProvider';
import { colors, fonts, radius, spacing } from '@/theme/tokens';

function formatShortDate(iso: string | null, locale: 'pt-BR' | 'en'): string | null {
  if (!iso) return null;
  try {
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return null;
  }
}

/**
 * Neutral read-only plan status card for the Owner Settings screen.
 * Intentionally omits pricing, purchase actions, and external checkout links
 * to remain strictly compliant with Google Play's Payments Policy.
 */
export function MobileSubscriptionCard() {
  const { isOwner } = useAuth();
  const { locale } = useI18n();

  const subscriptionQuery = useQuery({
    queryKey: ['billing-subscription'],
    queryFn: () => billingApi.getSubscription(),
    enabled: isOwner,
    staleTime: 60_000,
    retry: false,
  });

  if (!isOwner || !subscriptionQuery.data) {
    return null;
  }

  const sub = subscriptionQuery.data;

  const planLabel = sub.billingExempt
    ? locale === 'pt-BR'
      ? 'Conta Fundador'
      : 'Founder Account'
    : sub.planCode === 'SOLO'
      ? 'Solo'
      : sub.planCode === 'TEAM'
        ? locale === 'pt-BR'
          ? 'Equipe'
          : 'Team'
        : sub.planCode === 'CUSTOM'
          ? locale === 'pt-BR'
            ? 'Personalizado'
            : 'Custom'
          : locale === 'pt-BR'
            ? 'Teste Grátis'
            : 'Free Trial';

  const statusMeta = sub.billingExempt
    ? {
        label: locale === 'pt-BR' ? 'Ativo' : 'Active',
        bg: colors.successSoft,
        border: colors.successBorder,
        text: colors.successDark,
      }
    : sub.readOnly || sub.status === 'EXPIRED'
      ? {
          label: locale === 'pt-BR' ? 'Somente Leitura' : 'Read-Only',
          bg: colors.dangerSoft,
          border: colors.dangerBorder,
          text: colors.dangerDark,
        }
      : sub.status === 'PAST_DUE'
        ? {
            label: locale === 'pt-BR' ? 'Pendente' : 'Pending',
            bg: colors.warningSoft,
            border: colors.warningBorder,
            text: colors.warningDark,
          }
        : sub.status === 'TRIALING'
          ? {
              label:
                sub.daysRemainingInTrial !== null
                  ? locale === 'pt-BR'
                    ? `${sub.daysRemainingInTrial} dia(s)`
                    : `${sub.daysRemainingInTrial}d left`
                  : locale === 'pt-BR'
                    ? 'Em teste'
                    : 'Trial',
              bg: colors.infoSoft,
              border: colors.infoBorder,
              text: colors.infoDark,
            }
          : sub.status === 'CANCELED'
            ? {
                label: locale === 'pt-BR' ? 'Cancelado' : 'Canceled',
                bg: colors.neutralSoft,
                border: colors.neutralBorder,
                text: colors.neutralDark,
              }
            : {
                label: locale === 'pt-BR' ? 'Ativo' : 'Active',
                bg: colors.successSoft,
                border: colors.successBorder,
                text: colors.successDark,
              };

  const dateInfo = sub.billingExempt
    ? null
    : sub.status === 'TRIALING'
      ? formatShortDate(sub.trialEndsAt, locale)
      : formatShortDate(sub.currentPeriodEnd, locale);

  return (
    <View style={styles.group}>
      <Text style={styles.groupLabel}>
        {locale === 'pt-BR' ? 'PLANO DA OFICINA' : 'WORKSHOP PLAN'}
      </Text>
      <View style={styles.card}>
        <View style={styles.topRow}>
          <View style={styles.titleRow}>
            <View style={styles.iconBox}>
              <ShieldCheck size={17} color={colors.brandPrimary} strokeWidth={2.1} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.planTitle}>{planLabel}</Text>
              <Text style={styles.metaText}>
                {locale === 'pt-BR'
                  ? `${sub.activeUsersCount} de ${sub.maxActiveUsers} operador(es) ativo(s)`
                  : `${sub.activeUsersCount} of ${sub.maxActiveUsers} active operator(s)`}
                {dateInfo ? ` · ${locale === 'pt-BR' ? 'até' : 'until'} ${dateInfo}` : ''}
              </Text>
            </View>
          </View>
          <View
            style={[
              styles.badge,
              { backgroundColor: statusMeta.bg, borderColor: statusMeta.border },
            ]}
          >
            <Text style={[styles.badgeText, { color: statusMeta.text }]}>{statusMeta.label}</Text>
          </View>
        </View>

        {!sub.billingExempt ? (
          <Text style={styles.helperText}>
            {locale === 'pt-BR'
              ? 'A gestão do plano e faturas da oficina é feita pelo Painel Web.'
              : 'Workshop plan and invoice management is handled on the Web Dashboard.'}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    gap: 8,
  },
  groupLabel: {
    fontFamily: fonts.monoBold,
    fontSize: 11,
    letterSpacing: 0.7,
    color: colors.textMuted,
    paddingHorizontal: 4,
  },
  card: {
    backgroundColor: colors.bgSurface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.md,
    gap: spacing.sm,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    flex: 1,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: colors.brandPrimarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planTitle: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 14,
    color: colors.textPrimary,
  },
  metaText: {
    fontFamily: fonts.bodyRegular,
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 1,
  },
  badge: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  badgeText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 11,
  },
  helperText: {
    fontFamily: fonts.bodyRegular,
    fontSize: 11.5,
    color: colors.textMuted,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    paddingTop: spacing.sm,
  },
});
