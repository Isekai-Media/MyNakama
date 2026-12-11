/**
 * The alert door (Threat Model row 4) behind the layer (B1). The gate screens the tier label (amounts are numbers);
 * the label is what the alert channel's cap reads, and a label over the cap drops the alert, never cuts it.
 *
 * The viewer's own message (F-SEC-5, `params.message`) goes through the chat line's stages here, before the alert is
 * forwarded or parked (`cleanAlertMessage`): sanitized and made inert, cut whole at the record's cap, and read by the
 * tripwire. A tripwire hit clears the words and keeps the alert: the payment is still thanked, never refused, held or
 * dropped for its message. So every reader downstream (the event turn's fence in `avatar/brainTurns.ts`, the record
 * store's `data`) gets the cleaned words; the hub edge still strips the message (`avatar/brain.ts` `hubAlertParams`),
 * so it never reaches the renderer, a caption or the voice. An alert has no chat sender, so its address is `everyone`
 * only. A hold parks the alert until the streamer releases it. Called where the parsed alert leaves the Streamer.bot
 * client (stream/streamerBot/client.ts).
 */
import type { AlertEvent } from '../../core/events.js';
import { logger } from '../../core/logger.js';
import { cleanAlertMessage, evaluate, sanitizeText } from './check.js';
import type { SecurityLayerDeps } from './log.js';

function tierLabel(alert: AlertEvent): string {
  const tier = alert.params?.tier;
  return typeof tier === 'string' ? tier : '';
}

/** The alert with its message cleaned, or cleared on a tripwire hit. An alert with no message is the same object. */
function withCleanMessage(alert: AlertEvent): AlertEvent {
  const params = alert.params;
  if (!params || !Object.prototype.hasOwnProperty.call(params, 'message')) return alert;
  const raw = params.message;
  const clean = typeof raw === 'string' ? cleanAlertMessage(raw) : null;
  const { message: _dropped, ...rest } = params;
  void _dropped;
  if (clean === null) logger.info({ kind: alert.kind, platform: alert.platform, why: typeof raw === 'string' && raw.trim() ? 'blocked_unsafe' : 'empty' }, 'alert message cleared by the security layer; the alert is kept');
  const next = clean === null ? rest : { ...rest, message: clean };
  return { ...alert, params: Object.keys(next).length ? next : undefined };
}

/** Decide one parsed alert: `forward` runs now (allow), on release (hold), or never (drop). */
export function gateAlert(alert: AlertEvent, layer: SecurityLayerDeps, forward: (alert: AlertEvent) => void): 'allow' | 'hold' | 'drop' {
  const ev = evaluate({ channel: 'alert', text: tierLabel(alert), sender: { role: 'unknown' }, markers: [], test: alert.test }, layer.config());
  const d = ev.decision;
  const cleaned = withCleanMessage(alert);
  if (d.kind === 'allow') {
    forward(cleaned);
    return 'allow';
  }
  // The log names the alert (its kind and user are bounded at the parser), sanitized again here.
  const shown = { decision: d, text: sanitizeText(`${alert.kind} from ${alert.user}${tierLabel(alert) ? ` (${tierLabel(alert)})` : ''}`) };
  if (d.kind === 'hold') {
    layer.log.hold('alert', { ...shown, decision: d }, () => forward(cleaned));
    return 'hold';
  }
  layer.log.record('alert', shown);
  return 'drop';
}
