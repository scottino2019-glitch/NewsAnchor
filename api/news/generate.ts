import { translate } from 'google-translate-api-x';

const getTtsLangCode = (rawLang: string = 'it-IT') => {
  const raw = (rawLang || '').toLowerCase().trim();
  const parenMatch = raw.match(/\(([a-z]{2}(?:-[a-z]{2,4})?)\)\s*$/);
  const l = parenMatch ? parenMatch[1] : raw;
  if (l.startsWith('it')) return 'it';
  if (l.startsWith('en')) return 'en';
  if (l.startsWith('fr')) return 'fr';
  if (l.startsWith('es')) return 'es';
  if (l.startsWith('de')) return 'de';
  if (l.startsWith('ja')) return 'ja';
  if (l.startsWith('zh')) return 'zh-CN';
  if (l.startsWith('ko')) return 'ko';
  if (l.startsWith('hi')) return 'hi';
  if (l.startsWith('ru')) return 'ru';
  if (l.startsWith('pl')) return 'pl';
  if (l.startsWith('uk')) return 'uk';
  if (l.startsWith('cs')) return 'cs';
  if (l.startsWith('pt')) return 'pt';
  if (l.startsWith('nl')) return 'nl';
  if (l.startsWith('tr')) return 'tr';
  if (l.startsWith('ar')) return 'ar';
  return 'it';
};

async function translateWithGoogle(input: string | string[], targetLangCode: string): Promise<any> {
  if (!input) return input;
  try {
    const res = await translate(input as any, { to: targetLangCode });
    if (Array.isArray(res)) {
      return res.map((r: any) => r.text || '');
    }
    return (res as any)?.text || input;
  } catch (err: any) {
    console.warn('Google translation error:', err.message);
    return input;
  }
}

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const { topic = 'Notizie di Oggi', language = 'it-IT', anchorGender = 'female' } = body;
    const langCode = getTtsLangCode(language);
    const cleanTopic = String(topic || '').trim() || 'Accordo storico e innovazione tecnologica';

    const baseRundown = {
      channelName: 'TG NOTIZIE 24',
      breakingHeadline: `ULTIM'ORA: Svolta decisiva su ${cleanTopic}`,
      tickerItems: [
        `ULTIM'ORA: Vertice internazionale concluso con intesa su ${cleanTopic}`,
        'ECONOMIA: Borse positive in Europa e a Wall Street, spinta sui titoli tecnologici',
        'SCIENZA: Annunciati nuovi risultati nella ricerca sulle energie sostenibili',
        'METEO: Temperature stabili e sole diffuso su tutta la penisola nel fine settimana',
        'SPAZIO: Completate con successo le manovre orbitali della nuova sonda',
        'ESTERI: Riaperti i negoziati bilaterali sulla cooperazione economica',
      ],
      slides: [
        {
          id: `slide-gen-1-${Date.now()}`,
          category: 'ULTIM’ORA',
          headline: `${cleanTopic}: Raggiunto Accordo Storico`,
          subHeadline: 'Risoluzione approvata al termine di una sessione straordinaria',
          script: `Buonasera e benvenuti alla nostra edizione delle notizie. Apriamo con gli sviluppi su ${cleanTopic}. Dopo una lunga trattativa, le parti hanno formalizzato un accordo storico che segna una svolta fondamentale per il settore.`,
          pipTitle: 'ACCORDO INTERNAZIONALE',
          pipSubtitle: 'Trattato approvato • Pieno consenso dei delegati',
          pipTag: 'DIRETTA',
          pipVisualKeyword: 'world',
          backgroundTheme: 'breaking_red',
        },
        {
          id: `slide-gen-2-${Date.now()}`,
          category: 'ECONOMIA & MERCATI',
          headline: 'Reazione Entusiasta delle Borse e Fiducia delle Imprese',
          subHeadline: 'Listini in forte rialzo e spread in sensibile diminuzione',
          script: 'Passiamo ai mercati finanziari. La notizia è stata accolta con estremo favore dagli investitori: le principali piazze azionarie chiudono in forte territorio positivo, guidate dal comparto tecnologico e industriale.',
          pipTitle: 'INDICI AZIONARI',
          pipSubtitle: 'Milano +2.3% • Francoforte +1.9% • Wall Street +1.6%',
          pipTag: 'BORSA',
          pipVisualKeyword: 'economy',
          backgroundTheme: 'financial_blue',
        },
        {
          id: `slide-gen-3-${Date.now()}`,
          category: 'SCIENZA & INNOVAZIONE',
          headline: 'Nuova Frontiera Tecnologica: Presentato Progetto Pilota',
          subHeadline: 'La comunità scientifica applaude i primi risultati della sperimentazione',
          script: 'Spazio all’innovazione: presentati oggi i risultati della nuova sperimentazione tecnologica ad alta efficienza. Gli ingegneri confermano un incremento prestazionale del quaranta per cento a fronte di un minor impatto ambientale.',
          pipTitle: 'RICERCA AVANZATA',
          pipSubtitle: 'Efficienza +40% • Brevetto internazionale depositato',
          pipTag: 'INNOVAZIONE',
          pipVisualKeyword: 'technology',
          backgroundTheme: 'cyber_globe',
        },
        {
          id: `slide-gen-4-${Date.now()}`,
          category: 'METEO & CHIUSURA',
          headline: 'Previsioni Meteo e Riepilogo dei Titoli Principali',
          subHeadline: 'Stabilità atmosferica e tempo primaverile nei prossimi giorni',
          script: 'In conclusione, uno sguardo al meteo: alta pressione dominante garantisce tempo soleggiato e clima mite. Grazie per aver seguito la nostra edizione, linea alla prossima rassegna informativa.',
          pipTitle: 'RADAR METEO',
          pipSubtitle: 'Pressione 1022 hPa • Cieli sereni su tutta la regione',
          pipTag: 'PREVISIONI',
          pipVisualKeyword: 'climate',
          backgroundTheme: 'newsroom_classic',
        },
      ],
      closingCredits: [
        { role: 'Conduttore Notiziario', name: anchorGender === 'female' ? 'Elena Rossi' : 'Marco Silvestri' },
        { role: 'Direttore Editoriale', name: 'Alessandro Conti' },
        { role: 'Caporedattore Esteri', name: 'Marco Silvestri' },
        { role: 'Regia & Grafiche Studio', name: 'Digital Studio Broadcast' },
        { role: 'Sintesi Vocale Google', name: 'Google Neural Audio TTS' },
        { role: 'Produzione Notiziario', name: 'Tutti i diritti riservati ©' },
      ],
    };

    if (langCode !== 'it') {
      const topTexts = [baseRundown.channelName, baseRundown.breakingHeadline, ...baseRundown.tickerItems];
      const translatedTop = await translateWithGoogle(topTexts, langCode);
      if (Array.isArray(translatedTop)) {
        baseRundown.channelName = translatedTop[0] || baseRundown.channelName;
        baseRundown.breakingHeadline = translatedTop[1] || baseRundown.breakingHeadline;
        baseRundown.tickerItems = translatedTop.slice(2);
      }

      const slideTexts: string[] = [];
      baseRundown.slides.forEach((s) => {
        slideTexts.push(s.category, s.headline, s.subHeadline, s.script, s.pipTitle, s.pipSubtitle, s.pipTag);
      });

      const translatedSlides = await translateWithGoogle(slideTexts, langCode);
      if (Array.isArray(translatedSlides)) {
        let idx = 0;
        baseRundown.slides.forEach((s) => {
          s.category = translatedSlides[idx++] || s.category;
          s.headline = translatedSlides[idx++] || s.headline;
          s.subHeadline = translatedSlides[idx++] || s.subHeadline;
          s.script = translatedSlides[idx++] || s.script;
          s.pipTitle = translatedSlides[idx++] || s.pipTitle;
          s.pipSubtitle = translatedSlides[idx++] || s.pipSubtitle;
          s.pipTag = translatedSlides[idx++] || s.pipTag;
        });
      }
    }

    return res.status(200).json(baseRundown);
  } catch (error: any) {
    console.error('Error generating news:', error);
    return res.status(500).json({ error: error?.message || 'Failed to generate news' });
  }
}
