// Anonymous AMA questions are delivered by email through FormSubmit
// (https://formsubmit.co): no account, no API key, no backend to deploy.
// The first question ever sent triggers a one-time activation email to this
// address; questions are delivered once that link is clicked.
const AMA_INBOX = 'fahmidinsefa@gmail.com';
const ENDPOINT = `https://formsubmit.co/ajax/${AMA_INBOX}`;
const TIMEOUT_MS = 15000;

export const AMA_QUESTION_MAX_LENGTH = 500;

/**
 * Sends an anonymous question. Only the question text is sent: no name,
 * email or other field that could identify the asker.
 */
export const submitAmaQuestion = async (text: string): Promise<void> => {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > AMA_QUESTION_MAX_LENGTH) {
    throw new Error('Question must be between 1 and ' + AMA_QUESTION_MAX_LENGTH + ' characters.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        question: trimmed,
        _subject: 'New anonymous AMA question',
        _template: 'box',
        _captcha: 'false',
      }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || String(data.success) !== 'true') {
      throw new Error(data.message || `AMA request failed (${res.status})`);
    }
  } finally {
    clearTimeout(timer);
  }
};
