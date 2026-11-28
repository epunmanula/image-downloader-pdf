import { describe, expect, it } from 'vitest';
import { formatSlideFilename } from '@/shared/utils';
import type { StoredSlideImage } from '@/shared/types';
import {
  clearAllSlides,
  deleteSessionSlides,
  getSlideImage,
  getSlidesBySession,
  getSlideSummariesBySession,
  makeSlideRecordId,
  saveSlideImage,
  setSlideRemoved,
} from '@/storage/indexedDb';

function makeDummySlide(sessionId: string, slideNumber: number): StoredSlideImage {
  const blob = new Blob([new Uint8Array([137, 80, 78, 71, slideNumber])], { type: 'image/png' });
  return {
    id: makeSlideRecordId(sessionId, slideNumber),
    sessionId,
    slideNumber,
    filename: formatSlideFilename(slideNumber, 'png'),
    format: 'png',
    width: 960,
    height: 540,
    byteSize: blob.size,
    sha256: `hash-${slideNumber}`,
    dhash: '0000000000000000',
    capturedAt: Date.now(),
    attempts: 1,
    blob,
    thumbnailDataUrl: 'data:image/jpeg;base64,AA==',
  };
}

describe('IndexedDB slide storage', () => {
  it('stores, retrieves in order, soft-removes, and cleans up 58 slides', async () => {
    await clearAllSlides();
    const sessionId = 'test_session_58';

    // Save out of order to verify sorted retrieval
    for (let i = 58; i >= 1; i -= 1) {
      await saveSlideImage(makeDummySlide(sessionId, i));
    }

    const all = await getSlidesBySession(sessionId);
    expect(all).toHaveLength(58);
    expect(all[0].slideNumber).toBe(1);
    expect(all[57].slideNumber).toBe(58);
    expect(all[57].filename).toBe('slide_058.png');

    await setSlideRemoved(sessionId, 5, true);
    const activeSummaries = await getSlideSummariesBySession(sessionId, false);
    expect(activeSummaries).toHaveLength(57);
    expect(activeSummaries.some((s) => s.slideNumber === 5)).toBe(false);

    const single = await getSlideImage(sessionId, 30);
    expect(single?.slideNumber).toBe(30);

    await deleteSessionSlides(sessionId);
    const afterDelete = await getSlidesBySession(sessionId, true);
    expect(afterDelete).toHaveLength(0);
  });
});
