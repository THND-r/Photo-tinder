# Photo Swipe

Android app for going through your gallery one photo at a time. Swipe left to queue a photo for deletion, swipe right to keep it.

## Changelog

### 1.3.0
- Top-right counter shows only "Delete N". A prompt appears when the queue reaches 2,000.
- Filmstrip order reversed: upcoming photos on the left, past photos on the right.
- Added the "Media management" permission, so Android 12+ may skip the confirmation when moving photos. The album screen has a help link.
- The app now asks "Permanently delete N photos?" before deleting.
- Photos that fail to load show the actual error reason.
- Albums show how many new photos they have since you last finished them.
- "Checked" date is green under a month, yellow over a month, red over 3 months.
- Opening an already finished album no longer resets its "checked" date.

### 1.2.0
- Pinch to zoom (up to 5x) and drag to pan.
- Filmstrip under the photo showing the last 3 and next 3 photos. Past photos are tinted red (deleted) or green (kept).
- Albums show the date you last finished them, in green.
- Gallery-style square view of albums with a preview of each album's newest photo, with a button to switch to the list view.
- Hold on a photo to move it to another album.
- Deletion queue limited to 2,000 photos.
- Attempted fix for "All photos" not being in chronological order.

### 1.1.0
- Remembers your position and queued deletions per album. Reopening an album asks whether to continue or start over.
- Photos sorted oldest first.
- Date shown for each photo.
- Loading spinner, plus a "can't load this photo" message with skip and delete options.
- Next photo is preloaded underneath the current card.
- Review screen before deleting: tap a queued photo to keep it.
- Android back button returns to the album list instead of closing the app.
- Album counts refresh when you return to the list and count photos only.
- New app icon.

### 1.0.0
- First version: pick an album, swipe left to queue a photo for deletion or right to keep it, undo, and delete the queue in one step.

## Known limitations
- Moving photos may still ask for confirmation. It needs Android 12 or newer and the Media management permission turned on in your phone's settings. I haven't confirmed that the move function benefits from it.
- Deleting is permanent. There is no trash.
- Some photos that appear in your gallery may not load in the app. The cause isn't confirmed.
- "All photos" ordering may still be off for photos with wrong or missing dates.
- Albums finished before 1.3.0 show no "new photos" count until you finish them once more.
