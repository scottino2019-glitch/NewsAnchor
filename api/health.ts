export default function handler(_req: any, res: any) {
  return res.status(200).json({
    status: 'ok',
    services: {
      speechSynthesis: 'Google Neural & Android TTS Engine',
      translator: 'Google Translate Engine (google-translate-api-x)',
    },
  });
}
