import React from 'react';
import { useTranslation } from 'react-i18next';
import {
    DEFAULT_DEEPSEEK_API_URL,
    DEFAULT_DEEPSEEK_MODEL,
    isValidWebDeepSeekApiUrl,
    readStoredWebDeepSeekConfig,
    saveStoredWebDeepSeekConfig,
    testWebDeepSeekConnection,
    type WebDeepSeekConfig,
} from '../../../../../services/webDeepSeek';
import { AiConnectionTestReply, AiConnectionTestStatus } from '../AiConnectionTest';
import { Button, Group, Row, TextField, Value, option, type SettingsGroupDef } from '../../kit';

const AI: SettingsGroupDef = { id: 'electronSettings', titleKey: 'options.aiServiceProviders' };
const O = {
    key: option(AI, 'openaiApiKey', 'options.aiApiKey'),
    url: option(AI, 'openaiApiUrl', 'options.aiApiUrl'),
    model: option(AI, 'openaiApiModel', 'options.aiModel'),
};

const WebDeepSeekSettings: React.FC = () => {
    const { t } = useTranslation();
    const stored = readStoredWebDeepSeekConfig();
    const [apiKey, setApiKey] = React.useState('');
    const [hasSavedKey, setHasSavedKey] = React.useState(Boolean(stored?.apiKey));
    const [apiUrl, setApiUrl] = React.useState(stored?.apiUrl ?? DEFAULT_DEEPSEEK_API_URL);
    const [model, setModel] = React.useState(stored?.model ?? DEFAULT_DEEPSEEK_MODEL);
    const [saveStatus, setSaveStatus] = React.useState<'idle' | 'saved'>('idle');
    const [testing, setTesting] = React.useState(false);
    const [testResult, setTestResult] = React.useState<AiConnectionTestResult | null>(null);

    React.useEffect(() => {
        setTestResult(null);
    }, [apiKey, apiUrl, model, hasSavedKey]);

    const effectiveKey = apiKey.trim() || stored?.apiKey || '';
    const canConnect = Boolean(effectiveKey && model.trim() && isValidWebDeepSeekApiUrl(apiUrl));

    const save = () => {
        const next: WebDeepSeekConfig = {
            apiKey: effectiveKey,
            apiUrl: apiUrl.trim() || DEFAULT_DEEPSEEK_API_URL,
            model: model.trim() || DEFAULT_DEEPSEEK_MODEL,
        };
        saveStoredWebDeepSeekConfig(next);
        setHasSavedKey(true);
        setApiKey('');
        setSaveStatus('saved');
        setTestResult(null);
    };

    const clearKey = () => {
        saveStoredWebDeepSeekConfig({ apiKey: '', apiUrl, model });
        setHasSavedKey(false);
        setApiKey('');
        setSaveStatus('idle');
        setTestResult(null);
    };

    const runTest = async () => {
        if (!canConnect || testing) return;
        setTesting(true);
        setTestResult(null);
        const result = await testWebDeepSeekConnection({
            apiKey: effectiveKey,
            apiUrl: apiUrl.trim(),
            model: model.trim(),
        });
        setTestResult(result);
        setTesting(false);
    };

    return (
        <Group def={AI}>
            <Row label={t('options.aiProvider')}>
                <Value>DeepSeek</Value>
            </Row>
            <Row option={O.key}>
                <span className="flex min-w-0 items-center gap-2">
                    <TextField
                        type="password"
                        value={apiKey}
                        onChange={setApiKey}
                        placeholder={hasSavedKey ? t('options.aiApiKeySavedPlaceholder') : ''}
                    />
                    {hasSavedKey && <Button onClick={clearKey}>{t('options.aiApiKeyClear')}</Button>}
                </span>
            </Row>
            <Row option={O.url}>
                <TextField value={apiUrl} onChange={setApiUrl} placeholder={DEFAULT_DEEPSEEK_API_URL} />
            </Row>
            <Row option={O.model}>
                <TextField value={model} onChange={setModel} placeholder={DEFAULT_DEEPSEEK_MODEL} />
            </Row>
            <Row
                label={testResult && <AiConnectionTestStatus result={testResult} />}
                below={testResult && <AiConnectionTestReply result={testResult} />}
            >
                {saveStatus === 'saved' && <Value>{t('options.settingsSaved')}</Value>}
                <Button onClick={() => void runTest()} disabled={!canConnect || testing}>
                    {t(testing ? 'options.aiTestRunning' : 'options.aiTestConnection')}
                </Button>
                <Button variant="primary" onClick={save} disabled={!canConnect}>
                    {t('options.save')}
                </Button>
            </Row>
            <Row notice={t('options.webDeepSeekLocalStorage')} />
        </Group>
    );
};

export default WebDeepSeekSettings;
