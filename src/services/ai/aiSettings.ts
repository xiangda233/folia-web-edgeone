// Shared form contract: the desktop keeps its existing settings names and credential bridge.
export type AiSettings = {
    AI_PROVIDER: string;
    AI_PROVIDER_PRESET: string;
    GEMINI_API_KEY: string;
    GEMINI_API_MODEL: string;
    OPENAI_API_KEY: string;
    OPENAI_API_URL: string;
    OPENAI_API_MODEL: string;
    OPENAI_API_TEMPERATURE: string;
    OPENAI_API_STREAM: boolean;
    USE_SYSTEM_PROXY_FOR_AI: boolean;
};

export type SavedAiProfile = {
    settings: AiSettings;
    keyOrigin: string | null;
};

export type WebAiDocument = {
    version: 1;
    active: string;
    profiles: Partial<Record<string, SavedAiProfile>>;
};
