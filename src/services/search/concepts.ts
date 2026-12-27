/**
 * A hand-built bridge between how students ask and how a catalogue is written.
 *
 * This is not semantics and does not pretend to be. It is a small, auditable
 * map of the vocabulary gap that keyword matching falls into: a student types
 * "earthquake", the record says "structural analysis"; they type "farming",
 * the subject heading says "Agronomy". Every entry here was chosen against
 * what is actually in this catalogue, and a librarian can read and correct it.
 *
 * When real embeddings arrive they replace this as the *primary* signal. Keep
 * it anyway: it costs nothing, works offline, and is the only part of search
 * anyone can explain to a student who asks why a result appeared.
 *
 * Expansions are deliberately weaker than a direct hit — see `engine.ts` — so
 * a record that genuinely contains the word always outranks one reached
 * through here.
 */
export const CONCEPTS: Record<string, string[]> = {
  // Engineering and the built environment
  earthquake: ['seismic', 'structural', 'structure', 'engineering', 'building'],
  seismic: ['earthquake', 'structural', 'engineering'],
  building: ['structural', 'structure', 'construction', 'civil', 'engineering'],
  construction: ['structural', 'civil', 'engineering', 'building'],
  bridge: ['structural', 'civil', 'engineering'],
  concrete: ['structural', 'civil', 'construction', 'engineering'],
  beam: ['structural', 'engineering'],
  signal: ['digital', 'processing', 'engineering', 'electrical'],

  // Agriculture
  farming: ['agriculture', 'agronomy', 'crop', 'soil', 'maize'],
  farm: ['agriculture', 'agronomy', 'crop', 'soil'],
  crop: ['agriculture', 'agronomy', 'maize', 'soil'],
  harvest: ['crop', 'agriculture', 'agronomy'],
  fertiliser: ['soil', 'fertility', 'agriculture'],
  fertilizer: ['soil', 'fertility', 'agriculture'],
  planting: ['crop', 'agriculture', 'agronomy'],

  // Health
  disease: ['medicine', 'health', 'tropical', 'clinical', 'public'],
  illness: ['medicine', 'health', 'clinical'],
  malaria: ['tropical', 'medicine', 'public', 'health'],
  body: ['anatomy', 'physiology', 'human'],
  nursing: ['health', 'medicine', 'clinical'],
  epidemic: ['public', 'health', 'epidemiology', 'survey'],

  // Law
  crime: ['criminology', 'penal', 'law', 'criminal'],
  criminal: ['criminology', 'penal', 'law'],
  prison: ['penal', 'criminology', 'reform', 'law'],
  constitution: ['constitutional', 'law', 'nigerian'],
  court: ['law', 'cases', 'constitutional'],

  // Environment and place
  mining: ['tin', 'plateau', 'land', 'degradation', 'environmental'],
  pollution: ['environmental', 'degradation', 'management'],
  land: ['degradation', 'environmental', 'plateau', 'geography'],
  climate: ['environmental', 'geography', 'management'],

  // Study skills and method
  dissertation: ['research', 'methods', 'thesis'],
  thesis: ['research', 'methods', 'dissertation'],
  methodology: ['research', 'methods'],
  statistics: ['mathematical', 'modelling', 'methods', 'research'],
  survey: ['research', 'methods', 'dataset', 'data'],

  // Business
  money: ['financial', 'accounting', 'finance'],
  finance: ['financial', 'accounting', 'management'],
  business: ['management', 'accounting', 'financial'],

  // Teaching
  teaching: ['curriculum', 'education', 'instructional', 'pedagogy'],
  school: ['education', 'curriculum', 'teaching'],
  pedagogy: ['curriculum', 'education', 'instructional'],

  // Language and culture
  poetry: ['oral', 'hausa', 'literature', 'humanities'],
  literature: ['poetry', 'oral', 'humanities', 'arts'],
  culture: ['humanities', 'oral', 'social', 'memory'],
}

/** Words that carry no retrieval signal in a catalogue search. */
export const STOPWORDS = new Set([
  'a', 'about', 'all', 'an', 'and', 'any', 'anything', 'are', 'as', 'at', 'be', 'between',
  'by', 'can', 'could', 'do', 'does', 'find', 'for', 'from', 'get', 'give', 'has', 'have',
  'how', 'i', 'in', 'into', 'is', 'it', 'its', 'like', 'looking', 'me', 'my', 'need',
  'of', 'on', 'or', 'show', 'some', 'something', 'that', 'the', 'their', 'them', 'there',
  'they', 'this', 'to', 'use', 'using', 'want', 'was', 'what', 'when', 'where', 'which',
  'who', 'why', 'will', 'with', 'would', 'you', 'your',
])
