import { useBetaFeature } from '../../beta/hooks/useBetaFeatures';
import { forwardRef, useCallback, useImperativeHandle, useRef, useState, type ChangeEvent } from 'react';
import { MdAttachFile, MdClose, MdInsertDriveFile } from 'react-icons/md';
import AiModelPicker from '../../ai-models/components/ai-model-picker';
import BetaBadge from '../../beta/components/beta-badge';
import { ORBIT_FEATURE } from '../../ai-models/utils/ai-models';
import HarveyChatInput from '../../core/components/harvey-chat/harvey-chat-input';
import VoiceInputButton, { VoiceInputBar } from '../../core/components/voice-input';
import { useDictation } from '../../core/hooks/useDictation';
import { useVoiceSettings } from '../../core/hooks/useVoiceSettings';
import type { OrbitChat, OrbitPendingAttachment } from '../hooks/useOrbitChat';

const ACCEPTED_EXTENSIONS = ['.csv', '.tsv', '.txt', '.yml', '.yaml'];
const MAX_FILE_BYTES = 512 * 1024;

export interface OrbitComposerHandle {
  /** Opens the file picker, for an "import a file" shortcut elsewhere. */
  pickFile: () => void;
  /** Attaches a file from elsewhere, such as one dropped on the conversation. */
  attachFile: (file: File) => void;
  focus: () => void;
}

interface Props {
  chat: OrbitChat;
  placeholder?: string;
}

/** The message box, with the file a message can carry. */
const OrbitComposer = forwardRef<OrbitComposerHandle, Props>(function OrbitComposer(
  { chat, placeholder = 'Ask ORBIT about your organizations, teams or pricings...' },
  ref
) {
  const beta = useBetaFeature('consumption-terms');
  const voiceBeta = useBetaFeature('orbit-voice-input');
  const voice = useVoiceSettings().enabled && voiceBeta;
  const extensions = beta ? [...ACCEPTED_EXTENSIONS, '.md', '.markdown'] : ACCEPTED_EXTENSIONS;
  const [value, setValue] = useState('');
  const [attachment, setAttachment] = useState<OrbitPendingAttachment | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const disabled = chat.availability !== 'available';

  const handleSend = useCallback(
    (text: string) => {
      if (disabled || chat.isSending) return;
      const sent = attachment;
      // The box empties at once; the message is already on its way.
      setValue('');
      setAttachment(null);
      void chat.send(text, sent);
    },
    [attachment, chat, disabled]
  );

  const attachFile = useCallback(
    async (file: File) => {
      const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
      if (!extensions.includes(extension)) {
        chat.reportError(`ORBIT reads ${extensions.join(', ')} files. Save spreadsheets as CSV first.`);
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        chat.reportError(`"${file.name}" is larger than ${MAX_FILE_BYTES / 1024} KB.`);
        return;
      }
      setAttachment({ filename: file.name, content: await file.text(), size: file.size });
      wrapperRef.current?.querySelector('textarea')?.focus();
    },
    [chat, extensions]
  );

  const handleFile = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file) void attachFile(file);
    },
    [attachFile]
  );

  // What is dictated goes after what is typed, to review and send by hand.
  const focusEnd = useCallback(() => {
    const textarea = wrapperRef.current?.querySelector('textarea');
    textarea?.focus();
    // The caret goes to the end once React has written the text.
    setTimeout(() => textarea?.setSelectionRange(textarea.value.length, textarea.value.length), 0);
  }, []);
  const dictation = useDictation({ value, onChange: setValue, onDone: focusEnd, enabled: voice });

  useImperativeHandle(ref, () => ({
    pickFile: () => fileInputRef.current?.click(),
    attachFile: file => void attachFile(file),
    focus: () => wrapperRef.current?.querySelector('textarea')?.focus(),
  }));

  return (
    <div ref={wrapperRef}>
      <input
        ref={fileInputRef}
        type="file"
        accept={extensions.join(',')}
        onChange={handleFile}
        className="hidden"
      />
      <HarveyChatInput
        value={value}
        onChange={setValue}
        onSend={handleSend}
        disabled={disabled}
        // While dictating, the box shows what is heard: it is not edited or sent until the text is in.
        busy={chat.isSending || dictation.active}
        readOnly={dictation.active}
        showHint={false}
        below={<AiModelPicker feature={ORBIT_FEATURE} disabled={chat.isSending} className="mt-1" />}
        allowEmpty={attachment !== null}
        placeholder={
          attachment
            ? 'Say what to do with the file (optional)...'
            : chat.isSending
              ? chat.activity
                ? 'ORBIT is answering. You can type your next message...'
                : 'ORBIT is answering in another conversation...'
              : placeholder
        }
        disabledPlaceholder={
          chat.availability === 'unavailable' ? 'ORBIT is not available right now' : 'Connecting to ORBIT...'
        }
        header={
          attachment && (
            <div className="mb-2 flex items-center gap-2 animate-slide-up">
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-tp-hairline bg-tp-surface px-2 py-1 text-[12px] text-tp-ink">
                <MdInsertDriveFile size={14} className="shrink-0 text-tp-primary" />
                <span className="truncate">{attachment.filename}</span>
                <span className="shrink-0 text-tp-stone">
                  · {Math.max(1, Math.round(attachment.size / 1024))} KB
                </span>
                <button
                  type="button"
                  onClick={() => setAttachment(null)}
                  aria-label="Remove file"
                  className="cursor-pointer rounded p-0.5 text-tp-steel transition-colors hover:bg-tp-hairline-soft hover:text-tp-ink"
                >
                  <MdClose size={13} />
                </button>
              </span>
            </div>
          )
        }
        leading={
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled || chat.isSending}
            aria-label="Attach a CSV, TSV, text or pricing YAML file"
            title="Attach a CSV, TSV, text or pricing YAML file"
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-tp-steel transition-colors hover:bg-tp-hairline-soft hover:text-tp-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            <MdAttachFile size={18} />
          </button>
        }
        trailing={voice ? <VoiceInputButton voice={dictation.voice} disabled={disabled} /> : null}
        footer={voice ? <VoiceInputBar voice={dictation.voice} badge={<BetaBadge />} /> : null}
      />
    </div>
  );
});

export default OrbitComposer;
