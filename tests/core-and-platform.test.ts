import { describe, expect, it } from 'vitest';
import { classifyError } from '../src/core/error-envelope.js';
import { getPhotoshopCapabilities, parsePhotoshopVersion } from '../src/platform/capabilities.js';
import { parseRegistryPhotoshopEntries } from '../src/platform/windows-detector.js';
import { decodeWindowsResultFile } from '../src/platform/windows-script-bridge.js';
import { parseExtendScriptPayload } from '../src/utils/extendscript-result.js';
import { jsString, jsStringLiteral } from '../src/utils/js-string.js';

describe('Windows registry & version parsing', () => {
  it('sorts numeric registry versions so 210.0 beats 90.0', () => {
    const sample = `
HKEY_LOCAL_MACHINE\\SOFTWARE\\Adobe\\Photoshop\\90.0
    ApplicationPath    REG_SZ    C:\\Program Files\\Adobe\\Adobe Photoshop CC 2015\\

HKEY_LOCAL_MACHINE\\SOFTWARE\\Adobe\\Photoshop\\210.0
    ApplicationPath    REG_SZ    C:\\Program Files\\Adobe\\Adobe Photoshop 2027\\
`;
    const entries = parseRegistryPhotoshopEntries(sample);
    expect(entries).toHaveLength(2);
    expect(entries[0].version).toBe('210.0');
    expect(entries[0].path).toContain('2027');
  });

  it('parses 2027, 210.0, and 27.6 accurately for capabilities', () => {
    expect(parsePhotoshopVersion('2027').year).toBe(2027);
    expect(parsePhotoshopVersion('210.0').year).toBe(2027);
    expect(parsePhotoshopVersion('27.6').major).toBe(27);

    const caps = getPhotoshopCapabilities('2027');
    expect(caps.features.select_subject_v2).toBe(true);
    expect(caps.features.generative_fill).toBe(true);
    expect(caps.features.generative_upscale).toBe(true);
    expect(caps.features.uxp_plugin_api).toBe(true);
  });
});

describe('Windows UTF-16 LE & ExtendScript literal parsing', () => {
  it('decodes UTF-16 LE BOM buffers cleanly', () => {
    const text = '({ok:true, name:"Poster – 2027"})';
    const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    const decoded = decodeWindowsResultFile(buf);
    const parsed = parseExtendScriptPayload(decoded) as Record<string, unknown>;
    expect(parsed.ok).toBe(true);
    expect(parsed.name).toBe('Poster – 2027');
  });

  it('escapes non-ASCII & quotes safely in jsStringLiteral', () => {
    const literal = jsStringLiteral('He said "Hi" — C:\\path');
    expect(literal).toContain('\\"Hi\\"');
    expect(literal).toContain('\\\\path');
    expect(literal).toContain('\\u2014');
    expect(jsString('a\nb')).toBe('a\\nb');
  });
});

describe('Error classification', () => {
  it('detects UAC elevation / COM 429 mismatch', () => {
    const env = classifyError("Failed to connect to Photoshop COM (429) - ActiveX component can't create object");
    expect(env.code).toBe('uac_elevation_mismatch');
    expect(env.suggested_next_tool).toBe('photoshop_ping');
  });

  it('detects scratch disk full (-25010)', () => {
    const env = classifyError('Could not complete your request (number: -25010)');
    expect(env.code).toBe('scratch_disk_full');
  });
});
