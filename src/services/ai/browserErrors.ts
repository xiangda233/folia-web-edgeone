import i18n from '../../i18n/config';

// Localized browser-owned failures. Provider-supplied diagnostics retain their original text.
const ERROR_KEYS: Record<string, string | undefined> = {
    'Invalid AI API URL.': 'url',
    'AI API URL must use HTTPS (localhost may use HTTP).': 'https',
    'AI API URL must have no credentials, query parameters or fragment.': 'urlCredentials',
    'Choose a provider endpoint; AI keys are not sent to this Folia site.': 'ownSite',
    'Unknown AI provider.': 'provider',
    'API URL is required for a custom AI provider.': 'customUrl',
    'Choose a valid AI model.': 'model',
    'AI API Key is not configured in settings.': 'missingKey',
    'Invalid API key.': 'key',
    'API key must not appear in the API URL.': 'keyInUrl',
    'AI request cancelled': 'cancel',
    'AI request timed out.': 'timeout',
    'Invalid or oversized AI response.': 'invalidResponse',
    'Network or browser CORS failure. Check the endpoint, network and provider browser-access policy.': 'network',
    'Missing provider body adapter.': 'bodyAdapter',
    'The provider returned no usable answer (content policy).': 'blocked',
    'AI output was truncated; shorten the input or choose another model.': 'cutoff',
    'AI request failed.': 'failed',
    'AI spent its output budget on reasoning.': 'reasoning',
    'AI returned empty content.': 'empty',
    'Invalid theme JSON returned by AI.': 'themeJson',
    'AI theme must contain light and dark themes.': 'themeModes'
};

export const translateBrowserAiError = (message: string): string => {
    if (message.startsWith('AI stream error: ')) return i18n.t('options.webAiError_stream', { detail: message.slice(17) });
    const key = ERROR_KEYS[message];
    return key ? i18n.t('options.webAiError_' + key) : message;
};
