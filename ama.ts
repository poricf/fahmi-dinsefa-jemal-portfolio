// AMA questions and contact-form messages are delivered by email through FormSubmit
// (https://formsubmit.co): no account, no API key, no backend to deploy.
// The first question ever sent triggers a one-time activation email to this
// address; questions are delivered once that link is clicked.
const AMA_INBOX = 'fahmidinsefa@gmail.com';
const ENDPOINT = `https://formsubmit.co/ajax/${AMA_INBOX}`;
// FormSubmit can be slow to answer (over a minute has been seen), so wait generously
const TIMEOUT_MS = 90000;

export const AMA_QUESTION_MAX_LENGTH = 500;

// Posts a form to FormSubmit and throws unless it reports success.
const sendForm = async (fields: Record<string, string>): Promise<void> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ...fields, _template: 'box', _captcha: 'false' }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || String(data.success) !== 'true') {
      throw new Error(data.message || `Form request failed (${res.status})`);
    }
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Sends an anonymous question. Only the question text is sent: no name,
 * email or other field that could identify the asker.
 */
export const submitAmaQuestion = async (text: string): Promise<void> => {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > AMA_QUESTION_MAX_LENGTH) {
    throw new Error('Question must be between 1 and ' + AMA_QUESTION_MAX_LENGTH + ' characters.');
  }
  await sendForm({ question: trimmed, _subject: 'New anonymous AMA question' });
};

/** Sends a contact-form message; replies go straight to the sender's address. */
export const submitContactMessage = async (name: string, email: string, message: string): Promise<void> => {
  await sendForm({
    name: name.trim(),
    email: email.trim(),
    message: message.trim(),
    _replyto: email.trim(),
    _subject: `Portfolio message from ${name.trim() || 'a visitor'}`,
  });
};
