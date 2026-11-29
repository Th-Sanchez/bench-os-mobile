import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { colors, fonts, radius } from '@/theme/tokens';
import type {
  CustomerGeoPoint,
  CustomerNeighborhoodSummary,
  WorkshopLocation,
} from '@/types/api';
import { maskPhoneBR } from '@/utils/masks';

interface CustomerOriginsMapProps {
  points: CustomerGeoPoint[];
  neighborhoods: CustomerNeighborhoodSummary[];
  workshop: WorkshopLocation | null;
  focusedRegion: { lat: number; lng: number; label: string; nonce?: number } | null;
  locale: 'pt-BR' | 'en';
  onOpenCustomer?: (customerId: string) => void;
  onMapInteractionChange?: (interacting: boolean) => void;
}

function buildLeafletHtml(payload: {
  points: {
    customerId: string;
    customerName: string;
    phoneFormatted: string;
    formattedAddress: string | null;
    latitude: number;
    longitude: number;
  }[];
  neighborhoods: CustomerNeighborhoodSummary[];
  workshop: WorkshopLocation | null;
  locale: 'pt-BR' | 'en';
}): string {
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="${payload.locale}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body, #map {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: #F1F5F9;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .leaflet-popup-content-wrapper {
      border-radius: 12px;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18);
    }
    .leaflet-popup-content {
      margin: 10px 12px;
    }
    .popup-btn {
      display: inline-block;
      margin-top: 7px;
      padding: 5px 10px;
      border-radius: 9999px;
      background: #EFF6FF;
      border: 1px solid #BFDBFE;
      color: #2563EB;
      font-size: 11px;
      font-weight: 700;
      text-decoration: none;
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    (function() {
      var DATA = ${safeJson};

      function postToNative(msg) {
        try {
          var str = JSON.stringify(msg);
          if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
            window.ReactNativeWebView.postMessage(str);
          } else if (window.parent && window.parent !== window) {
            window.parent.postMessage(str, '*');
          }
        } catch (e) {}
      }

      function escapeHtml(raw) {
        if (!raw) return '';
        return String(raw)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      window.__benchosOpenCustomer = function(customerId) {
        postToNative({ type: 'OPEN_CUSTOMER', customerId: customerId });
      };

      if (typeof L === 'undefined') {
        postToNative({ type: 'MAP_ERROR' });
        return;
      }

      var map = L.map('map', {
        center: [-14.235, -51.9253],
        zoom: 4,
        zoomControl: true,
        attributionControl: true
      });

      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap',
        maxZoom: 19
      }).addTo(map);

      var mapEl = document.getElementById('map');
      mapEl.addEventListener('touchstart', function() {
        postToNative({ type: 'INTERACT', active: true });
      }, { passive: true });
      mapEl.addEventListener('touchend', function() {
        postToNative({ type: 'INTERACT', active: false });
      }, { passive: true });
      mapEl.addEventListener('touchcancel', function() {
        postToNative({ type: 'INTERACT', active: false });
      }, { passive: true });

      var bounds = [];
      var isEn = DATA.locale === 'en';

      // Proportional neighborhood concentration circles
      (DATA.neighborhoods || []).forEach(function(n) {
        if (n.centerLat == null || n.centerLng == null) return;
        var radius = Math.min(34, Math.max(12, 10 + Math.sqrt(n.customerCount) * 6));
        var circle = L.circleMarker([n.centerLat, n.centerLng], {
          radius: radius,
          color: '#1D4ED8',
          weight: 2,
          fillColor: '#3B82F6',
          fillOpacity: 0.24
        });
        var cityParts = [n.city, n.state].filter(Boolean).join(' - ');
        var unit = isEn
          ? (n.customerCount === 1 ? 'customer' : 'customers')
          : (n.customerCount === 1 ? 'cliente' : 'clientes');
        circle.bindPopup(
          '<div style="min-width:145px">' +
            '<div style="font-weight:700;font-size:13px;color:#0F172A">' + escapeHtml(n.neighborhood) + '</div>' +
            (cityParts ? '<div style="font-size:11px;color:#64748B;margin-top:1px">' + escapeHtml(cityParts) + '</div>' : '') +
            '<div style="margin-top:6px;font-size:12px;font-weight:600;color:#1D4ED8">' +
              n.customerCount + ' ' + unit + ' (' + Number(n.sharePercent || 0).toFixed(1) + '%)' +
            '</div>' +
          '</div>'
        );
        circle.addTo(map);
        bounds.push([n.centerLat, n.centerLng]);
      });

      // Individual customer pins (golden-angle jitter if multiple share exact centroid)
      var coordBuckets = {};
      (DATA.points || []).forEach(function(pt) {
        var key = pt.latitude.toFixed(4) + ',' + pt.longitude.toFixed(4);
        var dupIdx = coordBuckets[key] || 0;
        coordBuckets[key] = dupIdx + 1;

        var lat = pt.latitude;
        var lng = pt.longitude;
        if (dupIdx > 0) {
          var angle = dupIdx * 2.39996;
          var spread = 0.00055 * Math.sqrt(dupIdx);
          lat += Math.cos(angle) * spread;
          lng += Math.sin(angle) * spread;
        }

        var pin = L.circleMarker([lat, lng], {
          radius: 7,
          color: '#FFFFFF',
          weight: 2,
          fillColor: '#2563EB',
          fillOpacity: 0.95
        });

        pin.bindPopup(
          '<div style="min-width:165px">' +
            '<div style="font-weight:700;font-size:13px;color:#0F172A">' + escapeHtml(pt.customerName) + '</div>' +
            '<div style="font-size:11px;color:#475569;margin-top:2px">' + escapeHtml(pt.phoneFormatted) + '</div>' +
            (pt.formattedAddress ? '<div style="font-size:11px;color:#64748B;margin-top:4px">' + escapeHtml(pt.formattedAddress) + '</div>' : '') +
            '<button type="button" class="popup-btn" onclick="window.__benchosOpenCustomer(\\'' + escapeHtml(pt.customerId) + '\\')">' +
              (isEn ? 'Open profile →' : 'Abrir ficha →') +
            '</button>' +
          '</div>'
        );
        pin.addTo(map);
        bounds.push([lat, lng]);
      });

      // Highlighted Workshop reference marker
      if (DATA.workshop && DATA.workshop.latitude != null && DATA.workshop.longitude != null) {
        var w = DATA.workshop;
        var workshopIcon = L.divIcon({
          className: '',
          iconSize: [36, 44],
          iconAnchor: [18, 42],
          popupAnchor: [0, -38],
          html: '<div style="position:relative;width:36px;height:44px;display:flex;align-items:flex-start;justify-content:center;">' +
            '<div style="width:34px;height:34px;border-radius:9999px;background:linear-gradient(135deg,#F97316,#EA580C);border:3px solid #FFFFFF;box-shadow:0 4px 12px rgba(234,88,12,0.45);display:flex;align-items:center;justify-content:center;color:#FFFFFF;">' +
              '<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
                '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/>' +
                '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/>' +
                '<path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/>' +
                '<path d="M2 7h20"/>' +
                '<path d="M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/>' +
              '</svg>' +
            '</div>' +
            '<div style="position:absolute;bottom:2px;left:50%;transform:translateX(-50%);width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-top:9px solid #EA580C;"></div>' +
          '</div>'
        });

        var workshopMarker = L.marker([w.latitude, w.longitude], {
          icon: workshopIcon,
          zIndexOffset: 1000
        });
        workshopMarker.bindPopup(
          '<div style="min-width:170px">' +
            '<span style="display:inline-block;padding:2px 7px;border-radius:9999px;background:#FFEDD5;color:#C2410C;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em">' +
              (isEn ? 'Your Workshop' : 'Sua Oficina') +
            '</span>' +
            '<div style="font-weight:700;font-size:13px;color:#0F172A;margin-top:5px">' + escapeHtml(w.name) + '</div>' +
            (w.address ? '<div style="font-size:11px;color:#64748B;margin-top:3px">' + escapeHtml(w.address) + '</div>' : '') +
          '</div>'
        );
        workshopMarker.addTo(map);
        bounds.push([w.latitude, w.longitude]);
      }

      if (bounds.length === 1) {
        map.setView(bounds[0], 14, { animate: false });
      } else if (bounds.length > 1) {
        map.fitBounds(L.latLngBounds(bounds), { padding: [32, 32], maxZoom: 15 });
      }

      window.__benchosFlyTo = function(lat, lng) {
        map.flyTo([lat, lng], 14, { duration: 0.7 });
      };

      postToNative({ type: 'MAP_READY' });
    })();
  </script>
</body>
</html>`;
}

export function CustomerOriginsMap({
  points,
  neighborhoods,
  workshop,
  focusedRegion,
  locale,
  onOpenCustomer,
  onMapInteractionChange,
}: CustomerOriginsMapProps) {
  const webViewRef = useRef<WebView<object> | null>(null);
  const [loading, setLoading] = useState(true);
  const [mapError, setMapError] = useState(false);

  const html = useMemo(() => {
    return buildLeafletHtml({
      points: points.map((p) => ({
        customerId: p.customerId,
        customerName: p.customerName,
        phoneFormatted: maskPhoneBR(p.phone),
        formattedAddress: p.formattedAddress,
        latitude: p.latitude,
        longitude: p.longitude,
      })),
      neighborhoods,
      workshop,
      locale,
    });
  }, [points, neighborhoods, workshop, locale]);

  useEffect(() => {
    if (!focusedRegion || Platform.OS === 'web') return;
    const lat = Number(focusedRegion.lat);
    const lng = Number(focusedRegion.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    webViewRef.current?.injectJavaScript(
      `window.__benchosFlyTo && window.__benchosFlyTo(${lat}, ${lng}); true;`
    );
  }, [focusedRegion]);

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        customerId?: string;
        active?: boolean;
      };
      if (msg.type === 'MAP_READY') {
        setLoading(false);
        setMapError(false);
      } else if (msg.type === 'MAP_ERROR') {
        setLoading(false);
        setMapError(true);
      } else if (msg.type === 'OPEN_CUSTOMER' && msg.customerId && onOpenCustomer) {
        onOpenCustomer(msg.customerId);
      } else if (msg.type === 'INTERACT' && onMapInteractionChange) {
        onMapInteractionChange(Boolean(msg.active));
      }
    } catch {
      // Ignore malformed bridge messages
    }
  };

  if (Platform.OS === 'web') {
    return (
      <View style={styles.container}>
        <iframe
          title="Customer Origin Map"
          srcDoc={html}
          style={{ width: '100%', height: '100%', border: 0 }}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <WebView<object>
        ref={webViewRef}
        originWhitelist={['*']}
        source={{ html, baseUrl: 'https://benchos.app.br' }}
        style={styles.webview}
        javaScriptEnabled
        domStorageEnabled
        nestedScrollEnabled
        scrollEnabled={false}
        onMessage={handleMessage}
        onLoadEnd={() => setLoading(false)}
        onError={() => {
          setLoading(false);
          setMapError(true);
        }}
      />

      {loading ? (
        <View style={styles.overlay} pointerEvents="none">
          <ActivityIndicator size="small" color={colors.brandPrimary} />
          <Text style={styles.overlayText}>
            {locale === 'pt-BR' ? 'Carregando mapa...' : 'Loading map...'}
          </Text>
        </View>
      ) : null}

      {mapError ? (
        <View style={styles.overlay}>
          <Text style={styles.overlayText}>
            {locale === 'pt-BR'
              ? 'Sem conexão para carregar o mapa.'
              : 'Unable to load map tiles.'}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    height: 340,
    width: '100%',
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgSubtle,
    overflow: 'hidden',
    position: 'relative',
  },
  webview: {
    flex: 1,
    backgroundColor: colors.bgSubtle,
  },
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(248, 250, 252, 0.88)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  overlayText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12.5,
    color: colors.textSecondary,
  },
});
