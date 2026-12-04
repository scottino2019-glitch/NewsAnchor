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
    const { text, headline, script, category, pipTitle, targetLanguage = 'en' } = body;
    const langCode = getTtsLangCode(targetLanguage);

    if (headline !== undefined || script !== undefined) {
      const batchTexts: string[] = [
        headline || '',
        script || '',
        category || '',
        pipTitle || '',
      ];

      const translated = await translateWithGoogle(batchTexts, langCode);
      const [transHeadline, transScript, transCategory, transPip] = Array.isArray(translated)
        ? translated
        : [headline, script, category, pipTitle];

      return res.status(200).json({
        translatedHeadline: transHeadline || headline,
        translatedScript: transScript || script,
        translatedCategory: transCategory || category,
        translatedPipTitle: transPip || pipTitle,
        translatedText: transScript || script,
        provider: 'google_translate',
      });
    }

    if (text) {
      const translatedText = await translateWithGoogle(text, langCode);
      return res.status(200).json({
        translatedText: typeof translatedText === 'string' ? translatedText : text,
        provider: 'google_translate',
      });
    }

    return res.status(400).json({ error: 'Nessun testo fornito per la traduzione' });
  } catch (error: any) {
    console.error('Translation error:', error?.message);
    return res.status(500).json({ error: error?.message || 'Translation failed' });
  }
}
