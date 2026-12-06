import { isUxpBridgeReachable } from './uxp-bridge-client.js';

export interface ParsedPhotoshopVersion {
  major: number;
  minor: number;
  year?: number;
  raw: string;
}

export interface PhotoshopCapabilities {
  version: string;
  parsed: ParsedPhotoshopVersion;
  features: {
    select_subject_v2: boolean;
    generative_fill: boolean;
    generative_remove: boolean;
    generative_expand: boolean;
    generative_upscale: boolean;
    sky_replacement_native: boolean;
    neural_filters: boolean;
    uxp_bridge_reachable: boolean;
    uxp_plugin_api: boolean;
  };
}

/**
 * Parse Photoshop version strings cleanly across:
 * - Year strings: "2025", "2026", "2027"
 * - App versions: "26.4", "27.6.0"
 * - Windows Adobe registry keys: "180.0" (2024), "190.0" (2025), "200.0" (2026), "210.0" (2027)
 */
export function parsePhotoshopVersion(version: string): ParsedPhotoshopVersion {
  const trimmed = version.trim();
  const yearMatch = trimmed.match(/\b(20\d{2})\b/);
  if (yearMatch) {
    const year = Number.parseInt(yearMatch[1], 10);
    return {
      major: year - 1999,
      minor: 0,
      year,
      raw: version,
    };
  }

  const numeric = trimmed.match(/(\d+)\.?(\d*)/);
  if (numeric) {
    const major = Number.parseInt(numeric[1], 10);
    const minor = numeric[2] ? Number.parseInt(numeric[2], 10) : 0;
    // Windows registry uses 140=2020 .. 210=2027 (approx year = 2006 + major/10)
    if (major >= 140) {
      const year = Math.round(2006 + major / 10);
      return { major: year - 1999, minor, year, raw: version };
    }
    const year = major >= 21 ? 1999 + major : undefined;
    return { major, minor, ...(year ? { year } : {}), raw: version };
  }

  return { major: 0, minor: 0, raw: version };
}

export function getPhotoshopCapabilities(version: string): PhotoshopCapabilities {
  const parsed = parsePhotoshopVersion(version);
  const major = parsed.major;
  const year = parsed.year;

  const uxpPluginApi = major > 23 || (major === 23 && parsed.minor >= 5) || (year !== undefined && year >= 2022);
  const selectSubjectV2 = major >= 23 || (year !== undefined && year >= 2022);
  const generativeFill = major >= 25 || (year !== undefined && year >= 2024);
  const generativeUpscale = major >= 27 || (year !== undefined && year >= 2025);

  return {
    version,
    parsed,
    features: {
      select_subject_v2: selectSubjectV2,
      generative_fill: generativeFill,
      generative_remove: generativeFill,
      generative_expand: generativeFill,
      generative_upscale: generativeUpscale,
      sky_replacement_native: generativeFill,
      neural_filters: false,
      uxp_bridge_reachable: false,
      uxp_plugin_api: uxpPluginApi,
    },
  };
}

export async function resolvePhotoshopCapabilities(version: string): Promise<PhotoshopCapabilities> {
  const base = getPhotoshopCapabilities(version);
  const bridgeUp = await isUxpBridgeReachable();
  return {
    ...base,
    features: {
      ...base.features,
      uxp_bridge_reachable: bridgeUp,
      neural_filters: bridgeUp && base.features.uxp_plugin_api,
    },
  };
}
