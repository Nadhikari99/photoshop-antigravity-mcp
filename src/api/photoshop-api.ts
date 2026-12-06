import { documentGuardScript, getTargetDocumentId } from '../core/document-target.js';
import type { PhotoshopConnection } from '../platform/connection.js';

export class ExtendScriptPhotoshopAPI {
  constructor(private readonly connection: PhotoshopConnection) {}

  async executeScript(
    script: string,
    timeoutMs?: number,
    options?: { launch?: boolean }
  ): Promise<unknown> {
    const wrapped = this.wrapInErrorHandling(script);
    return this.connection.executeScript(wrapped, timeoutMs, options);
  }

  private wrapInErrorHandling(script: string): string {
    const targetId = getTargetDocumentId();
    const documentGuard = typeof targetId === 'number' ? documentGuardScript(targetId) : '';

    return `
(function() {
  var __originalRulerUnits = null;
  var __originalTypeUnits = null;
  var __origDialogs = null;
  var __origAlert = null;
  var __origConfirm = null;
  var __origPrompt = null;
  try { __originalRulerUnits = app.preferences.rulerUnits; } catch (e) {}
  try { __originalTypeUnits = app.preferences.typeUnits; } catch (e) {}
  try { __origDialogs = app.displayDialogs; } catch (e) {}
  try { app.displayDialogs = DialogModes.NO; } catch (e) {}
  if (typeof alert !== 'undefined') {
    __origAlert = alert;
    alert = function(msg) { $.writeln('[MCP] ' + msg); };
  }
  if (typeof confirm !== 'undefined') {
    __origConfirm = confirm;
    confirm = function() { return true; };
  }
  if (typeof prompt !== 'undefined') {
    __origPrompt = prompt;
    prompt = function(msg, def) { return def || ''; };
  }

  try {
    try { app.preferences.rulerUnits = Units.PIXELS; } catch (e) {}
    try { app.preferences.typeUnits = TypeUnits.POINTS; } catch (e) {}

    ${documentGuard}

    var result = (function() {
      ${script}
    })();
    if (typeof result === 'object' && result !== null) {
      return result.toSource ? result.toSource() : String(result);
    }
    return String(result);
  } catch (error) {
    var errorMessage = '';
    var errorNumber = '';
    try { errorMessage = error.message; } catch (e) {}
    try { errorNumber = String(error.number); } catch (e2) {}
    if (!errorMessage) {
      try { errorMessage = String(error); } catch (e3) { errorMessage = 'unknown'; }
    }
    if (errorNumber && errorNumber !== 'undefined' && errorNumber !== 'NaN') {
      return 'ERROR: ' + errorMessage + ' (number: ' + errorNumber + ')';
    }
    return 'ERROR: ' + errorMessage;
  } finally {
    try { if (__originalRulerUnits !== null) app.preferences.rulerUnits = __originalRulerUnits; } catch (e) {}
    try { if (__originalTypeUnits !== null) app.preferences.typeUnits = __originalTypeUnits; } catch (e) {}
    try { if (__origDialogs !== null) app.displayDialogs = __origDialogs; } catch (e) {}
    if (__origAlert !== null) { alert = __origAlert; }
    if (__origConfirm !== null) { confirm = __origConfirm; }
    if (__origPrompt !== null) { prompt = __origPrompt; }
  }
})();
`.trim();
  }
}
