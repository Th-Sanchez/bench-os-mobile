import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  Compass,
  MapPin,
  RefreshCw,
  Sparkles,
  Store,
  Users,
} from 'lucide-react-native';
import { customersApi } from '@/api/endpoints';
import { ApiError } from '@/api/http';
import { CustomerOriginsMap } from '@/components/customers/CustomerOriginsMap';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useSubscriptionAccess } from '@/hooks/useSubscriptionAccess';
import { useI18n } from '@/i18n/I18nProvider';
import { colors, fonts, radius, spacing } from '@/theme/tokens';

export function CustomerOriginsPanel() {
  const router = useRouter();
  const { locale, t } = useI18n();
  const { isReadOnly } = useSubscriptionAccess();
  const queryClient = useQueryClient();

  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const [isMapInteracting, setIsMapInteracting] = useState(false);
  const [focusedRegion, setFocusedRegion] = useState<{
    lat: number;
    lng: number;
    label: string;
    nonce: number;
  } | null>(null);

  const originsQuery = useQuery({
    queryKey: ['customers', 'origins'],
    queryFn: () => customersApi.getOrigins(),
  });

  const geocodeMutation = useMutation({
    mutationFn: () => customersApi.geocodeMissing(),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: ['customers'] });
      Alert.alert(
        locale === 'pt-BR' ? 'Mapa atualizado' : 'Map updated',
        res.geocodedCount > 0
          ? locale === 'pt-BR'
            ? `${res.geocodedCount} cliente(s) localizado(s) no mapa!`
            : `${res.geocodedCount} customer(s) pinned on the map!`
          : locale === 'pt-BR'
            ? 'Nenhuma nova coordenada encontrada. Tente informar cidade ou CEP no cliente.'
            : 'No new coordinates resolved. Try adding city or ZIP code.'
      );
    },
    onError: (err) => {
      Alert.alert(
        t.common.errorGeneric,
        err instanceof ApiError ? err.message : t.common.errorGeneric
      );
    },
  });

  if (originsQuery.isLoading) {
    return (
      <View style={styles.centerBox}>
        <ActivityIndicator size="large" color={colors.brandPrimary} />
        <Text style={styles.centerSub}>{t.common.loading}</Text>
      </View>
    );
  }

  const data = originsQuery.data;
  if (originsQuery.isError || !data) {
    return (
      <View style={styles.centerBox}>
        <Text style={styles.errorTitle}>
          {locale === 'pt-BR'
            ? 'Não foi possível carregar o mapa de clientes'
            : 'Unable to load customer origins'}
        </Text>
        <Button
          label={t.common.retry}
          variant="secondary"
          fullWidth={false}
          onPress={() => void originsQuery.refetch()}
        />
      </View>
    );
  }

  const coveragePct =
    data.totalCustomers > 0
      ? Math.round((data.customersWithAddress / data.totalCustomers) * 100)
      : 0;
  const topNeighborhood = data.neighborhoods[0] ?? null;

  const focusMapOn = (lat: number, lng: number, label: string, scrollToMap: boolean) => {
    setFocusedRegion({ lat, lng, label, nonce: Date.now() });
    if (scrollToMap) {
      scrollViewRef.current?.scrollTo({ y: 95, animated: true });
    }
  };

  return (
    <ScrollView
      ref={scrollViewRef}
      scrollEnabled={!isMapInteracting}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={originsQuery.isRefetching}
          onRefresh={() => void originsQuery.refetch()}
          tintColor={colors.brandPrimary}
        />
      }
    >
      {/* KPI Strip */}
      <View style={styles.kpiRow}>
        <Card style={styles.kpiCard}>
          <View style={styles.kpiHeader}>
            <Users size={13} color={colors.brandPrimary} />
            <Text style={styles.kpiLabel} numberOfLines={1}>
              {locale === 'pt-BR' ? 'COM ENDEREÇO' : 'WITH ADDRESS'}
            </Text>
          </View>
          <View style={styles.kpiValueRow}>
            <Text style={styles.kpiValueMono}>{data.customersWithAddress}</Text>
            <Text style={styles.kpiSubMono}>
              /{data.totalCustomers} ({coveragePct}%)
            </Text>
          </View>
        </Card>

        <Card style={styles.kpiCard}>
          <View style={styles.kpiHeader}>
            <MapPin size={13} color={colors.success} />
            <Text style={styles.kpiLabel} numberOfLines={1}>
              {locale === 'pt-BR' ? 'BAIRROS' : 'AREAS'}
            </Text>
          </View>
          <Text style={styles.kpiValueMono}>{data.neighborhoods.length}</Text>
        </Card>
      </View>

      <Card style={styles.topNeighborhoodCard}>
        <View style={styles.topNeighborhoodIcon}>
          <Sparkles size={15} color={colors.warning} />
        </View>
        <View style={styles.topNeighborhoodTextCol}>
          <Text style={styles.kpiLabel}>
            {locale === 'pt-BR' ? 'BAIRRO LÍDER (MARKETING)' : 'TOP NEIGHBORHOOD'}
          </Text>
          <Text style={styles.topNeighborhoodValue} numberOfLines={1}>
            {topNeighborhood
              ? `${topNeighborhood.neighborhood} (${topNeighborhood.customerCount})`
              : '—'}
          </Text>
        </View>
      </Card>

      {/* Interactive Map Card */}
      <Card style={styles.sectionCard}>
        <View style={styles.mapHeaderRow}>
          <View style={styles.mapTitleCol}>
            <View style={styles.sectionTitleRow}>
              <Compass size={16} color={colors.brandPrimary} />
              <Text style={styles.sectionTitle}>
                {locale === 'pt-BR' ? 'Mapa de Origem' : 'Origin Map'}
              </Text>
            </View>
            <Text style={styles.sectionSubtitle}>
              {locale === 'pt-BR'
                ? `${data.mappedCustomers} cliente(s) no mapa · Círculos maiores = mais clientes`
                : `${data.mappedCustomers} plotted · Larger circles = higher concentration`}
            </Text>
          </View>

          {data.unmappedWithAddress > 0 ? (
            <Pressable
              disabled={isReadOnly || geocodeMutation.isPending}
              onPress={() => geocodeMutation.mutate()}
              style={({ pressed }) => [
                styles.geocodeBtn,
                pressed && !isReadOnly && { opacity: 0.78 },
                (isReadOnly || geocodeMutation.isPending) && { opacity: 0.5 },
              ]}
            >
              {geocodeMutation.isPending ? (
                <ActivityIndicator size="small" color={colors.brandPrimary} />
              ) : (
                <RefreshCw size={13} color={colors.brandPrimary} />
              )}
              <Text style={styles.geocodeBtnText}>
                {locale === 'pt-BR'
                  ? `Localizar ${data.unmappedWithAddress}`
                  : `Pin ${data.unmappedWithAddress}`}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <CustomerOriginsMap
          points={data.points}
          neighborhoods={data.neighborhoods}
          workshop={data.workshop}
          focusedRegion={focusedRegion}
          locale={locale}
          onMapInteractionChange={setIsMapInteracting}
          onOpenCustomer={(customerId) => {
            router.push({
              pathname: '/customers/[customerId]',
              params: { customerId },
            });
          }}
        />

        {/* Map Legend & Workshop Reference */}
        <View style={styles.legendRow}>
          {data.workshop?.latitude != null && data.workshop?.longitude != null ? (
            <Pressable
              onPress={() => {
                if (data.workshop?.latitude != null && data.workshop?.longitude != null) {
                  focusMapOn(
                    data.workshop.latitude,
                    data.workshop.longitude,
                    '__workshop__',
                    false
                  );
                }
              }}
              style={({ pressed }) => [
                styles.workshopChip,
                pressed && { opacity: 0.78 },
              ]}
            >
              <Store size={13} color="#EA580C" />
              <Text style={styles.workshopChipText}>
                {locale === 'pt-BR' ? 'Sua oficina' : 'Your workshop'}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => router.push('/(tabs)/settings')}
              style={({ pressed }) => [
                styles.workshopHintChip,
                pressed && { opacity: 0.78 },
              ]}
            >
              <Store size={13} color="#EA580C" />
              <Text style={styles.workshopHintText} numberOfLines={2}>
                {data.workshop?.address
                  ? locale === 'pt-BR'
                    ? 'Endereço da oficina não localizado — confira cidade/CEP em Configurações'
                    : 'Workshop address not found — check city/ZIP in Settings'
                  : locale === 'pt-BR'
                    ? 'Cadastre o endereço da oficina em Configurações para vê-la no mapa'
                    : 'Add workshop address in Settings to pin your reference'}
              </Text>
            </Pressable>
          )}

          <View style={styles.customerLegend}>
            <View style={styles.customerLegendDot} />
            <Text style={styles.customerLegendText}>
              {locale === 'pt-BR' ? 'Clientes' : 'Customers'}
            </Text>
          </View>
        </View>
      </Card>

      {/* Top Neighborhoods Ranking */}
      <Card style={styles.sectionCard}>
        <View style={styles.rankingHeader}>
          <View style={styles.sectionTitleRow}>
            <MapPin size={16} color={colors.brandPrimary} />
            <Text style={styles.sectionTitle}>
              {locale === 'pt-BR' ? 'Ranking por Bairro' : 'Top Neighborhoods'}
            </Text>
          </View>
          <Text style={styles.rankingHint}>
            {locale === 'pt-BR' ? 'Toque para focar' : 'Tap to focus'}
          </Text>
        </View>

        {data.neighborhoods.length === 0 ? (
          <Text style={styles.emptyText}>
            {locale === 'pt-BR'
              ? 'Preencha o bairro ou CEP no cadastro de clientes para descobrir de onde vêm seus serviços.'
              : 'Fill in the neighborhood or ZIP code on customers to see where your demand comes from.'}
          </Text>
        ) : (
          <View style={styles.rankingList}>
            {data.neighborhoods.map((item) => {
              const canFocus = item.centerLat != null && item.centerLng != null;
              const isFocused = focusedRegion?.label === item.neighborhood;
              return (
                <Pressable
                  key={`${item.neighborhood}-${item.city ?? ''}-${item.state ?? ''}`}
                  disabled={!canFocus}
                  onPress={() => {
                    if (item.centerLat != null && item.centerLng != null) {
                      focusMapOn(item.centerLat, item.centerLng, item.neighborhood, true);
                    }
                  }}
                  style={({ pressed }) => [
                    styles.rankingItem,
                    isFocused && styles.rankingItemFocused,
                    pressed && canFocus && { opacity: 0.8 },
                  ]}
                >
                  <View style={styles.rankingTopRow}>
                    <View style={styles.rankingNameCol}>
                      <Text style={styles.rankingName} numberOfLines={1}>
                        {item.neighborhood}
                      </Text>
                      {item.city ? (
                        <Text style={styles.rankingCity} numberOfLines={1}>
                          {item.city}
                          {item.state ? `-${item.state}` : ''}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={styles.rankingCount}>
                      {item.customerCount}{' '}
                      <Text style={styles.rankingPct}>
                        ({item.sharePercent.toFixed(0)}%)
                      </Text>
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${Math.min(100, Math.max(6, item.sharePercent))}%` },
                      ]}
                    />
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </Card>

      {/* By City */}
      <Card style={styles.sectionCard}>
        <View style={styles.sectionTitleRow}>
          <Building2 size={16} color={colors.textSecondary} />
          <Text style={styles.sectionTitle}>
            {locale === 'pt-BR' ? 'Por Cidade' : 'By City'}
          </Text>
        </View>

        {data.cities.length === 0 ? (
          <Text style={styles.emptyText}>
            {locale === 'pt-BR'
              ? 'Nenhuma cidade cadastrada ainda.'
              : 'No cities recorded yet.'}
          </Text>
        ) : (
          <View style={styles.cityChipsWrap}>
            {data.cities.map((c) => (
              <View
                key={`${c.city}-${c.state ?? ''}`}
                style={styles.cityChip}
              >
                <Text style={styles.cityChipLabel}>
                  {c.city}
                  {c.state ? ` - ${c.state}` : ''}
                </Text>
                <View style={styles.cityChipBadge}>
                  <Text style={styles.cityChipBadgeText}>{c.customerCount}</Text>
                </View>
              </View>
            ))}
          </View>
        )}
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: 96,
    gap: 12,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 24,
    gap: 10,
  },
  centerSub: {
    fontFamily: fonts.bodyRegular,
    fontSize: 13.5,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  errorTitle: {
    fontFamily: fonts.headlineSemiBold,
    fontSize: 15.5,
    color: colors.dangerDark,
    textAlign: 'center',
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 10,
  },
  kpiCard: {
    flex: 1,
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  kpiHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  kpiLabel: {
    fontFamily: fonts.monoBold,
    fontSize: 10,
    letterSpacing: 0.5,
    color: colors.textMuted,
    flexShrink: 1,
  },
  kpiValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  kpiValueMono: {
    fontFamily: fonts.monoBold,
    fontSize: 22,
    color: colors.textPrimary,
  },
  kpiSubMono: {
    fontFamily: fonts.bodyMedium,
    fontSize: 11.5,
    color: colors.textMuted,
  },
  topNeighborhoodCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  topNeighborhoodIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topNeighborhoodTextCol: {
    flex: 1,
    gap: 2,
  },
  topNeighborhoodValue: {
    fontFamily: fonts.headlineBold,
    fontSize: 16,
    color: colors.textPrimary,
  },
  sectionCard: {
    gap: 12,
  },
  mapHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  mapTitleCol: {
    flex: 1,
    gap: 2,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  sectionTitle: {
    fontFamily: fonts.headlineBold,
    fontSize: 14.5,
    color: colors.textPrimary,
  },
  sectionSubtitle: {
    fontFamily: fonts.bodyRegular,
    fontSize: 11.5,
    color: colors.textMuted,
  },
  geocodeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.brandPrimarySoft,
    borderWidth: 1,
    borderColor: colors.brandPrimaryBorder,
  },
  geocodeBtnText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 11.5,
    color: colors.brandPrimary,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  workshopChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FDBA74',
  },
  workshopChipText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 11.5,
    color: '#9A3412',
  },
  workshopHintChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.md,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#FDBA74',
    flexShrink: 1,
  },
  workshopHintText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 11,
    color: '#9A3412',
    flexShrink: 1,
  },
  customerLegend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  customerLegendDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.brandPrimary,
    borderWidth: 1.5,
    borderColor: colors.bgSurface,
  },
  customerLegendText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 11.5,
    color: colors.textSecondary,
  },
  rankingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rankingHint: {
    fontFamily: fonts.bodyRegular,
    fontSize: 11,
    color: colors.textMuted,
  },
  emptyText: {
    fontFamily: fonts.bodyRegular,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.textMuted,
    textAlign: 'center',
    paddingVertical: 10,
  },
  rankingList: {
    gap: 8,
  },
  rankingItem: {
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radius.md,
    backgroundColor: colors.bgCanvas,
    padding: 10,
    gap: 7,
  },
  rankingItemFocused: {
    borderColor: colors.brandPrimary,
    backgroundColor: colors.brandPrimarySoft,
  },
  rankingTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rankingNameCol: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  rankingName: {
    fontFamily: fonts.bodyBold,
    fontSize: 13,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  rankingCity: {
    fontFamily: fonts.bodyRegular,
    fontSize: 11.5,
    color: colors.textMuted,
    flexShrink: 1,
  },
  rankingCount: {
    fontFamily: fonts.monoBold,
    fontSize: 12.5,
    color: colors.brandPrimaryPressed,
  },
  rankingPct: {
    fontFamily: fonts.bodyRegular,
    color: colors.textMuted,
  },
  progressTrack: {
    height: 6,
    width: '100%',
    borderRadius: radius.pill,
    backgroundColor: colors.borderSubtle,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radius.pill,
    backgroundColor: colors.brandPrimary,
  },
  cityChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  cityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgCanvas,
    borderRadius: radius.pill,
    paddingLeft: 11,
    paddingRight: 6,
    paddingVertical: 5,
  },
  cityChipLabel: {
    fontFamily: fonts.bodySemiBold,
    fontSize: 12,
    color: colors.textSecondary,
  },
  cityChipBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.brandPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  cityChipBadgeText: {
    fontFamily: fonts.monoBold,
    fontSize: 10.5,
    color: colors.textOnDark,
  },
});
