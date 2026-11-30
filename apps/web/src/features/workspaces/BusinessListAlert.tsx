import { ALERT_ROW, NoticeAlert } from '../../ui/native/NoticeAlert';

/**
 * The offer to start a Business or Work workspace's categories from its own list; the caller applies it. The
 * Business list's confirm keeps its test id; the Work list's has its own.
 */
export function BusinessListAlert({ list = 'business', onUse, onClose }: { list?: 'business' | 'work'; onUse: () => void; onClose: () => void }) {
  const name = list === 'work' ? 'Work' : 'Business';
  return (
    <NoticeAlert
      title={`Use the ${name} list`}
      text={`Adds the ${name === 'Work' ? 'work' : 'business'} categories and archives the unused personal ones. Categories with transactions stay.`}
      actions={
        <button
          type="button"
          data-testid={`use-${list}-list-confirm`}
          onClick={() => {
            onClose();
            onUse();
          }}
          className={`${ALERT_ROW} font-semibold`}
        >
          Use the {name} list
        </button>
      }
      closeLabel="Not now"
      onClose={onClose}
    />
  );
}
