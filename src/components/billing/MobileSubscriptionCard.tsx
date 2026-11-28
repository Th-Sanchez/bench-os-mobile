import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Clock,
  Globe,
  Lock,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react-native';
import { billingApi } from '@/api/endpoints';
import { useAuth } from '@/auth/AuthProvider';
import { useI18n } from '@/i18n/I18nProvider';
import { colors, fonts, radius, spacing } from '@/theme/tokens';

const WEB_PANEL_HOST = 'app.benchos.app.br';
const TRIAL_TOTAL_DAYS = 14;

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
 * Rich, read-only plan status card for the Owner Settings screen.
 * Intentionally omits pricing, purchase CTAs, and clickable external checkout links
 * to remain strictly compliant with Google Play's Payments Policy (anti-steering).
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
  const isPt = locale === 'pt-BR';
  const isExpired = !sub.billingExempt && (sub.readOnly || sub.status === 'EXPIRED');
  const isPastDue = !sub.billingExempt && !isExpired && sub.status === 'PAST_DUE';
  const isTrialing = !sub.billingExempt && !isExpired && sub.status === 'TRIALING';
  const isCanceled = !sub.billingExempt && !isExpired && sub.status === 'CANCELED';
  const needsAttention = isExpired || isPastDue || isTrialing;

  const planLabel = sub.billingExempt
    ? isPt
      ? 'Conta Fundador'
      : 'Founder Account'
    : sub.planCode === 'SOLO'
      ? 'BenchOS Solo'
      : sub.planCode === 'TEAM'
        ? isPt
          ? 'BenchOS Equipe'
          : 'BenchOS Team'
        : sub.planCode === 'CUSTOM'
          ? isPt
            ? 'Personalizado'
            : 'Custom'
          : isPt
            ? 'Teste Grátis'
            : 'Free Trial';

  const statusMeta = sub.billingExempt
    ? {
        label: isPt ? 'Ativo' : 'Active',
        accent: colors.success,
        accentDark: colors.successDark,
        softBg: colors.successSoft,
        border: colors.successBorder,
        Icon: ShieldCheck,
      }
    : isExpired
      ? {
          label: isPt ? 'Somente Leitura' : 'Read-Only',
          accent: colors.danger,
          accentDark: colors.dangerDark,
          softBg: colors.dangerSoft,
          border: colors.dangerBorder,
          Icon: Lock,
        }
      : isPastDue
        ? {
            label: isPt ? 'Pendente' : 'Pending',
            accent: colors.warning,
            accentDark: colors.warningDark,
            softBg: colors.warningSoft,
            border: colors.warningBorder,
            Icon: AlertTriangle,
          }
        : isTrialing
          ? {
              label:
                sub.daysRemainingInTrial !== null
                  ? isPt
                    ? sub.daysRemainingInTrial <= 1
                      ? 'Último dia'
                      : `${sub.daysRemainingInTrial} dias`
                    : `${sub.daysRemainingInTrial}d left`
                  : isPt
                    ? 'Em teste'
                    : 'Trial',
              accent:
                sub.daysRemainingInTrial !== null && sub.daysRemainingInTrial <= 3
                  ? colors.warning
                  : colors.brandPrimary,
              accentDark:
                sub.daysRemainingInTrial !== null && sub.daysRemainingInTrial <= 3
                  ? colors.warningDark
                  : colors.infoDark,
              softBg:
                sub.daysRemainingInTrial !== null && sub.daysRemainingInTrial <= 3
                  ? colors.warningSoft
                  : colors.infoSoft,
              border:
                sub.daysRemainingInTrial !== null && sub.daysRemainingInTrial <= 3
                  ? colors.warningBorder
                  : colors.infoBorder,
              Icon: Clock,
            }
          : isCanceled
            ? {
                label: isPt ? 'Cancelado' : 'Canceled',
                accent: colors.neutral,
                accentDark: colors.neutralDark,
                softBg: colors.neutralSoft,
                border: colors.neutralBorder,
                Icon: ShieldCheck,
              }
            : {
                label: isPt ? 'Ativo' : 'Active',
                accent: colors.success,
                accentDark: colors.successDark,
                softBg: colors.successSoft,
                border: colors.successBorder,
                Icon: ShieldCheck,
              };

  const StatusIcon = statusMeta.Icon;

  const dateInfo = sub.billingExempt
    ? null
    : isTrialing
      ? formatShortDate(sub.trialEndsAt, locale)
      : formatShortDate(sub.currentPeriodEnd, locale);

  const trialDaysLeft = Math.max(0, Math.min(TRIAL_TOTAL_DAYS, sub.daysRemainingInTrial ?? 0));
  const trialProgressPct = Math.round((trialDaysLeft / TRIAL_TOTAL_DAYS) * 100);
  const usersProgressPct =
    sub.maxActiveUsers > 0
      ? Math.min(100, Math.round((sub.activeUsersCount / sub.maxActiveUsers) * 100))
      : 0;

  const webPanelHeading = isExpired
    ? isPt
      ? 'Reative sua oficina no Painel Web'
      : 'Reactivate on the Web Dashboard'
    : isPastDue
      ? isPt
        ? 'Regularize pelo Painel Web'
        : 'Resolve on the Web Dashboard'
      : isTrialing
        ? isPt
          ? 'Gerencie seu plano no Painel Web'
          : 'Manage your plan on the Web Dashboard'
        : isPt
          ? 'Plano e faturas no Painel Web'
          : 'Plan & invoices on the Web Dashboard';

  const webPanelSubcopy = isExpired
    ? isPt
      ? 'Seus dados estão preservados. Acesse pelo navegador para liberar novas OS e edições:'
      : 'Your data is safe. Open in your browser to restore full access:'
    : isPastDue
      ? isPt
        ? 'Acesse pelo navegador para consultar faturas e evitar o modo somente leitura:'
        : 'Open in your browser to check invoices and avoid read-only mode:'
      : isPt
        ? 'Acesse pelo navegador do celular ou computador em:'
        : 'Open on your phone or computer browser at:';

  return (
    <View style={styles.group}>
      <Text style={styles.groupLabel}>
        {isPt ? 'PLANO DA OFICINA' : 'WORKSHOP PLAN'}
      </Text>

      <View
        style={[
          styles.card,
          {
            borderColor: needsAttention ? statusMeta.border : colors.borderSubtle,
            borderWidth: needsAttention ? 1.5 : 1,
          },
        ]}
      >
        {/* Colored Header Band */}
        <View style={[styles.headerBand, { backgroundColor: statusMeta.softBg }]}>
          <View style={styles.titleRow}>
            <View style={[styles.iconBox, { backgroundColor: colors.bgSurface, borderColor: statusMeta.border }]}>
              <StatusIcon size={18} color={statusMeta.accent} strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.planTitle}>{planLabel}</Text>
              <Text style={styles.headerSub}>
                {sub.billingExempt
                  ? isPt
                    ? 'Acesso completo liberado'
                    : 'Full access enabled'
                  : dateInfo
                    ? isTrialing
                      ? isPt
                        ? `Teste válido até ${dateInfo}`
                        : `Trial valid until ${dateInfo}`
                      : isPt
                        ? `Ciclo atual até ${dateInfo}`
                        : `Current period until ${dateInfo}`
                    : isExpired
                      ? isPt
                        ? 'Consulta liberada · escrita bloqueada'
                        : 'Viewing enabled · edits locked'
                      : isPt
                        ? 'Assinatura da oficina'
                        : 'Workshop subscription'}
              </Text>
            </View>
          </View>

          <View
            style={[
              styles.badge,
              { backgroundColor: colors.bgSurface, borderColor: statusMeta.border },
            ]}
          >
            <View style={[styles.badgeDot, { backgroundColor: statusMeta.accent }]} />
            <Text style={[styles.badgeText, { color: statusMeta.accentDark }]}>
              {statusMeta.label}
            </Text>
          </View>
        </View>

        <View style={styles.body}>
          {/* Progress Meter: Trial Countdown or Active Operators */}
          {isTrialing && sub.daysRemainingInTrial !== null ? (
            <View style={styles.meterBlock}>
              <View style={styles.meterHeader}>
                <Text style={styles.meterLabel}>
                  {isPt ? 'Período de teste' : 'Trial period'}
                </Text>
                <Text style={[styles.meterValue, { color: statusMeta.accentDark }]}>
                  {isPt
                    ? `${trialDaysLeft} de ${TRIAL_TOTAL_DAYS} dias restantes`
                    : `${trialDaysLeft} of ${TRIAL_TOTAL_DAYS} days left`}
                </Text>
              </View>
              <View style={styles.meterTrack}>
                <View
                  style={[
                    styles.meterFill,
                    { width: `${trialProgressPct}%`, backgroundColor: statusMeta.accent },
                  ]}
                />
              </View>
            </View>
          ) : null}

          <View style={styles.meterBlock}>
            <View style={styles.meterHeader}>
              <View style={styles.meterLabelRow}>
                <Users size={13} color={colors.textMuted} strokeWidth={2.2} />
                <Text style={styles.meterLabel}>
                  {isPt ? 'Operadores ativos' : 'Active operators'}
                </Text>
              </View>
              <Text style={styles.meterValue}>
                {sub.activeUsersCount} / {sub.maxActiveUsers}
              </Text>
            </View>
            <View style={styles.meterTrack}>
              <View
                style={[
                  styles.meterFill,
                  {
                    width: `${usersProgressPct}%`,
                    backgroundColor:
                      usersProgressPct >= 100 ? colors.warning : colors.brandPrimary,
                  },
                ]}
              />
            </View>
          </View>

          {/* Prominent Web Panel Callout (non-clickable text for Google Play compliance) */}
          {!sub.billingExempt ? (
            <View
              style={[
                styles.webCallout,
                needsAttention ? styles.webCalloutDark : styles.webCalloutSubtle,
              ]}
            >
              <View style={styles.webCalloutHeader}>
                <View
                  style={[
                    styles.webIconCircle,
                    needsAttention ? styles.webIconCircleDark : styles.webIconCircleSubtle,
                  ]}
                >
                  <Globe
                    size={15}
                    color={needsAttention ? colors.textOnDark : colors.brandPrimary}
                    strokeWidth={2.2}
                  />
                </View>
                <Text
                  style={[
                    styles.webCalloutTitle,
                    needsAttention ? styles.webCalloutTitleDark : styles.webCalloutTitleSubtle,
                  ]}
                >
                  {webPanelHeading}
                </Text>
              </View>

              <Text
                style={[
                  styles.webCalloutDesc,
                  needsAttention ? styles.webCalloutDescDark : styles.webCalloutDescSubtle,
                ]}
              >
                {webPanelSubcopy}
              </Text>

              <View
                style={[
                  styles.domainPill,
                  needsAttention ? styles.domainPillDark : styles.domainPillSubtle,
                ]}
              >
                <Text
                  selectable
                  style={[
                    styles.domainText,
                    needsAttention ? styles.domainTextDark : styles.domainTextSubtle,
                  ]}
                >
                  {WEB_PANEL_HOST}
                </Text>
              </View>

              <Text
                style={[
                  styles.webPathHint,
                  needsAttention ? styles.webPathHintDark : styles.webPathHintSubtle,
                ]}
              >
                {isPt
                  ? 'Menu Configurações › Plano & Assinatura'
                  : 'Settings › Plan & Subscription'}
              </Text>
            </View>
          ) : null}

          {/* Refresh status footer */}
          {!sub.billingExempt ? (
            <Pressable
              disabled={subscriptionQuery.isRefetching}
              onPress={() => void subscriptionQuery.refetch()}
              style={({ pressed }) => [
                styles.refreshBtn,
                pressed && styles.refreshBtnPressed,
                subscriptionQuery.isRefetching && { opacity: 0.6 },
              ]}
            >
              {subscriptionQuery.isRefetching ? (
                <ActivityIndicator size="small" color={colors.brandPrimary} />
              ) : (
                <RefreshCw size={14} color={colors.brandPrimary} strokeWidth={2.2} />
              )}
              <Text style={styles.refreshBtnText}>
                {subscriptionQuery.isRefetching
                  ? isPt
                    ? 'Verificando status...'
                    : 'Checking status...'
                  : isPt
                    ? 'Já atualizou no site? Atualizar status'
                    : 'Updated on the web? Refresh status'}
              </Text>
            </Pressable>
          ) : null}
        </View>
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
    borderRadius: radius.xl,
    overflow: 'hidden',
  },
  headerBand: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    flex: 1,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: radius.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planTitle: {
    fontFamily: fonts.headlineBold,
    fontSize: 15.5,
    color: colors.textPrimary,
  },
  headerSub: {
    fontFamily: fonts.bodyRegular,
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 1,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  badgeText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 11,
  },
  body: {
    padding: spacing.md + 2,
    gap: spacing.md,
  },
  meterBlock: {
    gap: 6,
  },
  meterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  meterLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  meterLabel: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: colors.textSecondary,
  },
  meterValue: {
    fontFamily: fonts.monoBold,
    fontSize: 11.5,
    color: colors.textPrimary,
  },
  meterTrack: {
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSubtle,
    overflow: 'hidden',
  },
  meterFill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  webCallout: {
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: 8,
  },
  webCalloutDark: {
    backgroundColor: colors.darkPillBg,
  },
  webCalloutSubtle: {
    backgroundColor: colors.bgCanvas,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  webCalloutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  webIconCircle: {
    width: 28,
    height: 28,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  webIconCircleDark: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  webIconCircleSubtle: {
    backgroundColor: colors.brandPrimarySoft,
  },
  webCalloutTitle: {
    flex: 1,
    fontFamily: fonts.headlineSemiBold,
    fontSize: 13.5,
  },
  webCalloutTitleDark: {
    color: colors.textOnDark,
  },
  webCalloutTitleSubtle: {
    color: colors.textPrimary,
  },
  webCalloutDesc: {
    fontFamily: fonts.bodyRegular,
    fontSize: 12,
    lineHeight: 17,
  },
  webCalloutDescDark: {
    color: '#CBD5E1',
  },
  webCalloutDescSubtle: {
    color: colors.textSecondary,
  },
  domainPill: {
    alignSelf: 'flex-start',
    borderRadius: radius.md,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderWidth: 1,
  },
  domainPillDark: {
    backgroundColor: 'rgba(37, 99, 235, 0.25)',
    borderColor: 'rgba(147, 197, 253, 0.45)',
  },
  domainPillSubtle: {
    backgroundColor: colors.bgSurface,
    borderColor: colors.brandPrimaryBorder,
  },
  domainText: {
    fontFamily: fonts.monoBold,
    fontSize: 13,
    letterSpacing: 0.2,
  },
  domainTextDark: {
    color: '#FFFFFF',
  },
  domainTextSubtle: {
    color: colors.brandPrimary,
  },
  webPathHint: {
    fontFamily: fonts.bodyMedium,
    fontSize: 11,
  },
  webPathHintDark: {
    color: '#94A3B8',
  },
  webPathHintSubtle: {
    color: colors.textMuted,
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    backgroundColor: colors.brandPrimarySoft,
    borderWidth: 1,
    borderColor: colors.brandPrimaryBorder,
  },
  refreshBtnPressed: {
    opacity: 0.78,
  },
  refreshBtnText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 12.5,
    color: colors.brandPrimary,
  },
});
