import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Clock, Lock } from 'lucide-react-native';
import { billingApi } from '@/api/endpoints';
import { setPaymentRequiredHandler } from '@/api/http';
import { useAuth } from '@/auth/AuthProvider';
import { useI18n } from '@/i18n/I18nProvider';
import { colors, fonts, radius, spacing } from '@/theme/tokens';

/**
 * Neutral, read-only subscription notice for the mobile companion app.
 * Intentionally omits prices, purchase CTAs, and external checkout URLs
 * to stay 100% compliant with Google Play's Payments Policy (anti-steering).
 */
export function MobileSubscriptionBanner() {
  const { isAuthenticated } = useAuth();
  const { locale } = useI18n();
  const queryClient = useQueryClient();

  const subscriptionQuery = useQuery({
    queryKey: ['billing-subscription'],
    queryFn: () => billingApi.getSubscription(),
    enabled: isAuthenticated,
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    setPaymentRequiredHandler(() => {
      void queryClient.invalidateQueries({ queryKey: ['billing-subscription'] });
    });
    return () => setPaymentRequiredHandler(null);
  }, [queryClient]);

  const sub = subscriptionQuery.data;
  if (!sub || sub.billingExempt) {
    return null;
  }

  if (sub.readOnly || sub.status === 'EXPIRED') {
    return (
      <View style={[styles.banner, styles.bannerDanger]}>
        <Lock size={16} color={colors.dangerDark} />
        <View style={styles.copy}>
          <Text style={[styles.title, { color: colors.dangerDark }]}>
            {locale === 'pt-BR' ? 'Modo somente leitura ativo' : 'Read-only mode active'}
          </Text>
          <Text style={[styles.subtitle, { color: colors.dangerDark }]}>
            {locale === 'pt-BR'
              ? 'Seus dados continuam seguros para consulta. Gerencie o plano da oficina pelo Painel Web.'
              : 'Your data remains safe for viewing. Manage your workshop plan on the Web Dashboard.'}
          </Text>
        </View>
      </View>
    );
  }

  if (sub.status === 'PAST_DUE') {
    return (
      <View style={[styles.banner, styles.bannerWarning]}>
        <AlertTriangle size={16} color={colors.warningDark} />
        <View style={styles.copy}>
          <Text style={[styles.title, { color: colors.warningDark }]}>
            {locale === 'pt-BR' ? 'Assinatura com pendência' : 'Subscription pending'}
          </Text>
          <Text style={[styles.subtitle, { color: colors.warningDark }]}>
            {locale === 'pt-BR'
              ? 'Consulte o Painel Web da oficina para regularizar e manter o acesso completo.'
              : 'Check your Web Dashboard to keep full access without interruption.'}
          </Text>
        </View>
      </View>
    );
  }

  if (
    sub.status === 'TRIALING' &&
    sub.daysRemainingInTrial !== null &&
    sub.daysRemainingInTrial <= 4
  ) {
    const days = sub.daysRemainingInTrial;
    return (
      <View style={[styles.banner, styles.bannerInfo]}>
        <Clock size={16} color={colors.infoDark} />
        <View style={styles.copy}>
          <Text style={[styles.title, { color: colors.infoDark }]}>
            {locale === 'pt-BR'
              ? days <= 1
                ? 'Período de teste termina hoje'
                : `Período de teste termina em ${days} dias`
              : `Trial ends in ${days} day${days === 1 ? '' : 's'}`}
          </Text>
          <Text style={[styles.subtitle, { color: colors.infoDark }]}>
            {locale === 'pt-BR'
              ? 'Acesse o Painel Web da oficina para conferir o status do plano.'
              : 'Check your workshop Web Dashboard for plan status details.'}
          </Text>
        </View>
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  bannerDanger: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerBorder,
  },
  bannerWarning: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warningBorder,
  },
  bannerInfo: {
    backgroundColor: colors.infoSoft,
    borderColor: colors.infoBorder,
  },
  copy: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 12.5,
  },
  subtitle: {
    fontFamily: fonts.bodyRegular,
    fontSize: 11.5,
    lineHeight: 16,
  },
});
