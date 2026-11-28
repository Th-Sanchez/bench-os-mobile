import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ChevronRight, Clock, Lock } from 'lucide-react-native';
import { billingApi } from '@/api/endpoints';
import { setPaymentRequiredHandler } from '@/api/http';
import { useAuth } from '@/auth/AuthProvider';
import { useI18n } from '@/i18n/I18nProvider';
import { colors, fonts, radius, spacing } from '@/theme/tokens';

const WEB_PANEL_HOST = 'app.benchos.app.br';

/**
 * Neutral, read-only subscription notice for the mobile companion app.
 * Intentionally omits prices, purchase CTAs, and external checkout URLs
 * to stay 100% compliant with Google Play's Payments Policy (anti-steering).
 */
export function MobileSubscriptionBanner() {
  const router = useRouter();
  const { isAuthenticated, isOwner } = useAuth();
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

  const handleOpenSettings = () => {
    if (isOwner) {
      router.push('/(tabs)/settings');
    }
  };

  if (sub.readOnly || sub.status === 'EXPIRED') {
    return (
      <Pressable
        disabled={!isOwner}
        onPress={handleOpenSettings}
        style={({ pressed }) => [
          styles.banner,
          styles.bannerDanger,
          pressed && isOwner && styles.bannerPressed,
        ]}
      >
        <View style={[styles.iconBadge, styles.iconBadgeDanger]}>
          <Lock size={15} color={colors.dangerDark} />
        </View>
        <View style={styles.copy}>
          <Text style={[styles.title, { color: colors.dangerDark }]}>
            {locale === 'pt-BR' ? 'Modo somente leitura ativo' : 'Read-only mode active'}
          </Text>
          <Text style={[styles.subtitle, { color: colors.dangerDark }]}>
            {locale === 'pt-BR' ? (
              <>
                Seus dados estão seguros. Gerencie o plano em{' '}
                <Text style={styles.hostInline}>{WEB_PANEL_HOST}</Text>.
              </>
            ) : (
              <>
                Your data is safe. Manage your plan at{' '}
                <Text style={styles.hostInline}>{WEB_PANEL_HOST}</Text>.
              </>
            )}
          </Text>
        </View>
        {isOwner ? <ChevronRight size={16} color={colors.dangerDark} /> : null}
      </Pressable>
    );
  }

  if (sub.status === 'PAST_DUE') {
    return (
      <Pressable
        disabled={!isOwner}
        onPress={handleOpenSettings}
        style={({ pressed }) => [
          styles.banner,
          styles.bannerWarning,
          pressed && isOwner && styles.bannerPressed,
        ]}
      >
        <View style={[styles.iconBadge, styles.iconBadgeWarning]}>
          <AlertTriangle size={15} color={colors.warningDark} />
        </View>
        <View style={styles.copy}>
          <Text style={[styles.title, { color: colors.warningDark }]}>
            {locale === 'pt-BR' ? 'Assinatura com pendência' : 'Subscription pending'}
          </Text>
          <Text style={[styles.subtitle, { color: colors.warningDark }]}>
            {locale === 'pt-BR' ? (
              <>
                Acesse <Text style={styles.hostInline}>{WEB_PANEL_HOST}</Text> no navegador para
                manter o acesso completo.
              </>
            ) : (
              <>
                Open <Text style={styles.hostInline}>{WEB_PANEL_HOST}</Text> in your browser to keep
                full access.
              </>
            )}
          </Text>
        </View>
        {isOwner ? <ChevronRight size={16} color={colors.warningDark} /> : null}
      </Pressable>
    );
  }

  if (
    sub.status === 'TRIALING' &&
    sub.daysRemainingInTrial !== null &&
    sub.daysRemainingInTrial <= 4
  ) {
    const days = sub.daysRemainingInTrial;
    return (
      <Pressable
        disabled={!isOwner}
        onPress={handleOpenSettings}
        style={({ pressed }) => [
          styles.banner,
          styles.bannerInfo,
          pressed && isOwner && styles.bannerPressed,
        ]}
      >
        <View style={[styles.iconBadge, styles.iconBadgeInfo]}>
          <Clock size={15} color={colors.infoDark} />
        </View>
        <View style={styles.copy}>
          <Text style={[styles.title, { color: colors.infoDark }]}>
            {locale === 'pt-BR'
              ? days <= 1
                ? 'Período de teste termina hoje'
                : `Período de teste termina em ${days} dias`
              : `Trial ends in ${days} day${days === 1 ? '' : 's'}`}
          </Text>
          <Text style={[styles.subtitle, { color: colors.infoDark }]}>
            {locale === 'pt-BR' ? (
              <>
                Confira o plano da oficina em{' '}
                <Text style={styles.hostInline}>{WEB_PANEL_HOST}</Text>.
              </>
            ) : (
              <>
                Check your workshop plan at{' '}
                <Text style={styles.hostInline}>{WEB_PANEL_HOST}</Text>.
              </>
            )}
          </Text>
        </View>
        {isOwner ? <ChevronRight size={16} color={colors.infoDark} /> : null}
      </Pressable>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 3,
  },
  bannerPressed: {
    opacity: 0.85,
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
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBadgeDanger: {
    backgroundColor: 'rgba(220, 38, 38, 0.12)',
  },
  iconBadgeWarning: {
    backgroundColor: 'rgba(217, 119, 6, 0.14)',
  },
  iconBadgeInfo: {
    backgroundColor: 'rgba(37, 99, 235, 0.12)',
  },
  copy: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontFamily: fonts.headlineSemiBold,
    fontSize: 13,
  },
  subtitle: {
    fontFamily: fonts.bodyRegular,
    fontSize: 11.5,
    lineHeight: 16.5,
  },
  hostInline: {
    fontFamily: fonts.monoBold,
    fontSize: 11.5,
  },
});
