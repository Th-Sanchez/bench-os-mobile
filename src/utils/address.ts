import { unmaskDigits } from '@/utils/masks';

export function maskCepBR(raw: string): string {
  const digits = unmaskDigits(raw).slice(0, 8);
  if (digits.length <= 5) return digits;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

export interface ViaCepResult {
  street: string;
  neighborhood: string;
  city: string;
  state: string;
}

export async function lookupViaCep(rawCep: string): Promise<ViaCepResult | null> {
  const digits = unmaskDigits(rawCep);
  if (digits.length !== 8) return null;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      erro?: boolean | string;
      logradouro?: string;
      bairro?: string;
      localidade?: string;
      uf?: string;
    };
    if (data.erro === true || data.erro === 'true') return null;
    return {
      street: (data.logradouro ?? '').trim(),
      neighborhood: (data.bairro ?? '').trim(),
      city: (data.localidade ?? '').trim(),
      state: (data.uf ?? '').trim().toUpperCase(),
    };
  } catch {
    return null;
  }
}

export interface AddressLike {
  zipCode?: string | null;
  street?: string | null;
  streetNumber?: string | null;
  addressComplement?: string | null;
  neighborhood?: string | null;
  city?: string | null;
  state?: string | null;
}

export function formatCustomerShortLocation(addr: AddressLike): string | null {
  const parts: string[] = [];
  if (addr.neighborhood) parts.push(addr.neighborhood);
  if (addr.city) {
    parts.push(addr.state ? `${addr.city} - ${addr.state}` : addr.city);
  } else if (addr.state) {
    parts.push(addr.state);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function formatCustomerFullAddress(addr: AddressLike): string | null {
  const streetBase = addr.street
    ? addr.streetNumber
      ? `${addr.street}, ${addr.streetNumber}`
      : addr.street
    : null;
  const line1 = streetBase
    ? addr.addressComplement
      ? `${streetBase} - ${addr.addressComplement}`
      : streetBase
    : addr.addressComplement || null;
  const line2 = formatCustomerShortLocation(addr);
  const cep = addr.zipCode ? `CEP ${maskCepBR(addr.zipCode)}` : null;
  const combined = [line1, line2, cep].filter(Boolean);
  return combined.length > 0 ? combined.join(' · ') : null;
}

export function buildGoogleMapsSearchUrl(addr: AddressLike): string | null {
  const streetLine = addr.street
    ? addr.streetNumber
      ? `${addr.street}, ${addr.streetNumber}`
      : addr.street
    : null;
  const locationLine = formatCustomerShortLocation(addr);
  const cep = addr.zipCode ? `CEP ${maskCepBR(addr.zipCode)}` : null;
  const query = [streetLine, locationLine, cep].filter(Boolean).join(', ');
  if (!query) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
