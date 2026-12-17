/**
 * Incident presenter registry: incident code -> title, body, technical summary
 * (diagnostics spec §6, copy deck §10, architecture spec §3). Pure copy module;
 * imports only domain/copy and TypeScript standard library.
 */
import { en, formatCopy, incidentPresenters } from '@/copy/en';
import { INCIDENT_CODES, type IncidentCode } from '@/domain/errors';

export interface IncidentPresenter {
  readonly title: string;
  readonly body: string;
  readonly summary: string | null;
  readonly known: boolean;
}

const KNOWN_CODE_SET: ReadonlySet<string> = new Set<string>(INCIDENT_CODES);

function buildRegistry(): Readonly<Record<IncidentCode, IncidentPresenter>> {
  const registry: Partial<Record<IncidentCode, IncidentPresenter>> = {};
  for (const code of INCIDENT_CODES) {
    const copy = incidentPresenters[code];
    registry[code] = Object.freeze({
      title: copy.title,
      body: copy.body,
      summary: copy.summary,
      known: true,
    });
  }
  return Object.freeze(registry as Record<IncidentCode, IncidentPresenter>);
}

export const INCIDENT_PRESENTERS = buildRegistry();

export const UNKNOWN_INCIDENT_PRESENTER: IncidentPresenter = Object.freeze({
  title: en.incident.unknownTitle,
  body: en.incident.unknownBody,
  summary: null,
  known: false,
});

export function isKnownIncidentCode(code: string): code is IncidentCode {
  return KNOWN_CODE_SET.has(code);
}

export function getIncidentPresenter(code: string | null | undefined): IncidentPresenter {
  if (typeof code === 'string' && isKnownIncidentCode(code)) {
    return INCIDENT_PRESENTERS[code];
  }
  return UNKNOWN_INCIDENT_PRESENTER;
}

/** Fixed stored technical summary sentence for a known incident code. */
export function getIncidentTechnicalSummary(code: IncidentCode): string {
  const presenter = INCIDENT_PRESENTERS[code];
  return presenter.summary ?? '';
}

/** First 8 characters of the incident UUID, used in the compact code line. */
export function shortIncidentRef(incidentId: string): string {
  return incidentId.slice(0, 8);
}

/** `Code {code} · Ref {shortId}` copy line. */
export function incidentCodeLine(code: string, incidentId: string): string {
  return formatCopy(en.incident.codeLine, {
    code,
    ref: shortIncidentRef(incidentId),
  });
}

export interface IncidentNoticeView {
  readonly code: string;
  readonly incidentId: string;
  readonly shortRef: string;
  readonly title: string;
  readonly body: string;
  readonly codeLine: string;
  readonly technicalSummary: string | null;
  readonly known: boolean;
}

export interface IncidentNoticeInput {
  readonly code: string;
  readonly incidentId: string;
  readonly summary?: string | null;
}

/**
 * Safe plain-text notice view for ErrorNotice / Incident sheet consumers.
 * Unknown/future codes use the generic fallback presenter and only show the
 * provided stored summary line if it is a non-empty string.
 */
export function buildIncidentNoticeView(input: IncidentNoticeInput): IncidentNoticeView {
  const presenter = getIncidentPresenter(input.code);
  const unknownSummary =
    typeof input.summary === 'string' && input.summary.length > 0 ? input.summary : null;
  return {
    code: input.code,
    incidentId: input.incidentId,
    shortRef: shortIncidentRef(input.incidentId),
    title: presenter.title,
    body: presenter.body,
    codeLine: incidentCodeLine(input.code, input.incidentId),
    technicalSummary: presenter.summary ?? unknownSummary,
    known: presenter.known,
  };
}
