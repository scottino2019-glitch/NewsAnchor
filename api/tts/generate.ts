import { Buffer } from 'node:buffer';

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

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const { text, language = 'it-IT', voice = 'google-it-female' } = body;

    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'Text is required for TTS' });
    }

    const cleanText = text
      .replace(/[\n\r]+/g, ' ')
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[–—]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
    const langCode = getTtsLangCode(language);
    const rawSentences = cleanText.split(/(?<=[.!?])\s+/).filter(Boolean);
    const splitByLength = (input: string, maxLen: number): string[] => {
      const out: string[] = [];
      const words = input.split(/\s+/).filter(Boolean);
      let current = '';
      for (const w of words) {
        if ((current ? `${current} ${w}` : w).length <= maxLen) {
          current = current ? `${current} ${w}` : w;
        } else {
          if (current) out.push(current);
          if (w.length > maxLen) {
            for (let i = 0; i < w.length; i += maxLen) {
              out.push(w.slice(i, i + maxLen));
            }
            current = '';
          } else {
            current = w;
          }
        }
      }
      if (current) out.push(current);
      return out;
    };

    const chunks: string[] = [];
    for (const s of rawSentences) {
      const trimmed = s.trim();
      if (!trimmed || /^[\s.,!?;:…"'()«»\-–—]+$/.test(trimmed)) continue;
      if (trimmed.length <= 140) {
        chunks.push(trimmed);
      } else {
        chunks.push(...splitByLength(trimmed, 140));
      }
    }

    const fetchTtsChunk = async (chunkText: string): Promise<Buffer | null> => {
      const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(chunkText)}&tl=${langCode}&client=tw-ob`;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await fetch(url, {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            },
            signal: AbortSignal.timeout(7000),
          });
          const ct = (response.headers.get('content-type') || '').toLowerCase();
          if (response.ok && (ct.includes('audio') || ct.includes('mpeg') || ct.includes('octet-stream'))) {
            const ab = await response.arrayBuffer();
            if (ab.byteLength > 256) {
              return Buffer.from(ab);
            }
          }
        } catch (err) {
          if (attempt === 1) {
            console.warn('Chunk TTS fetch error:', err);
          }
        }
      }
      return null;
    };

    const audioBuffers: Buffer[] = [];
    let allSucceeded = chunks.length > 0;
    for (const chunk of chunks) {
      const buf = await fetchTtsChunk(chunk);
      if (buf) {
        audioBuffers.push(buf);
      } else if (chunk.length > 70) {
        const subChunks = splitByLength(chunk, 70);
        let subAllOk = subChunks.length > 0;
        for (const sub of subChunks) {
          const subBuf = await fetchTtsChunk(sub);
          if (subBuf) {
            audioBuffers.push(subBuf);
          } else {
            subAllOk = false;
            break;
          }
        }
        if (!subAllOk) {
          allSucceeded = false;
          break;
        }
      } else {
        allSucceeded = false;
        break;
      }
    }

    if (allSucceeded && audioBuffers.length > 0) {
      const combined = Buffer.concat(audioBuffers);
      return res.status(200).json({
        audioData: combined.toString('base64'),
        chunks: audioBuffers.map((b) => b.toString('base64')),
        mimeType: 'audio/mp3',
        source: 'google_tts',
        voice,
      });
    }

    return res.status(200).json({
      fallback: true,
      source: 'browser_fallback',
      message: 'Using client Web Speech synthesis engine',
      voice,
    });
  } catch (error: any) {
    return res.status(200).json({
      fallback: true,
      source: 'browser_fallback',
      message: error?.message || 'Using client speech engine',
    });
  }
}
