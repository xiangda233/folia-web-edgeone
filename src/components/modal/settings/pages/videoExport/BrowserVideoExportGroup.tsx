import React, { useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserVideoExportContext } from '../../../../app/video-export/useBrowserVideoExport';
import { usePlaybackStore } from '../../../../../stores/usePlaybackStore';
import type { VideoExportStartMode } from '../../../../../types/videoExport';
import { Button, Group, Row, Segmented, option, type SettingsGroupDef } from '../../kit';

// Browser-only landing for the same recording ranges offered by the desktop remote control.
const VIDEO: SettingsGroupDef = { id: 'webVideoExport', titleKey: 'webVideoExport.title' };
const RANGE = option(VIDEO, 'webVideoExportRange', 'remote.rowRange');

const BrowserVideoExportGroup: React.FC = () => {
    const { t } = useTranslation();
    const controller = useContext(BrowserVideoExportContext);
    const song = usePlaybackStore(state => state.currentSong);
    const [mode, setMode] = useState<VideoExportStartMode>('from-start');
    if (!controller) return null;

    return (
        <Group def={VIDEO} foot={t(controller.supported ? 'webVideoExport.hint' : 'webVideoExport.unsupported')}>
            <Row option={RANGE}>
                <Segmented
                    value={mode}
                    options={[
                        { value: 'from-start', label: t('remote.exportFullSong') },
                        { value: 'current', label: t('remote.exportFromHere') },
                    ]}
                    onChange={setMode}
                />
                <Button variant="primary" onClick={() => { void controller.start(mode); }}
                    disabled={!song || !controller.supported || controller.busy}
                >
                    {t(controller.busy ? 'remote.preparing' : 'remote.startRecording')}
                </Button>
            </Row>
        </Group>
    );
};

export default BrowserVideoExportGroup;
