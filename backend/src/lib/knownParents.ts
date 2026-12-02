/**
 * knownParents.ts — the Verbund (parent organization) identifiers offered in the membership form,
 * with the display names the legacy allow-list portal publishes.
 * The names of omi.medizininformatik-initiative.de and bzkf.de are placeholders (the identifier
 * itself) until their official display names are known; this keeps the FHIR bundle unchanged.
 * Dependencies: none.
 */
export const KNOWN_PARENT_NAMES: Readonly<Record<string, string>> = {
  'medizininformatik-initiative.de': 'Medizininformatik-Initiative',
  'netzwerk-universitaetsmedizin.de': 'Netzwerk Universitätsmedizin',
  'eyematics.org': 'Eyematics',
  'dktk.dkfz.de': 'Deutsches Konsortium für Translationale Krebsforschung',
  'omi.medizininformatik-initiative.de': 'omi.medizininformatik-initiative.de',
  'bzkf.de': 'bzkf.de',
};
