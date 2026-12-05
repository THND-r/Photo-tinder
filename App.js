import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Image, Pressable, FlatList, Animated, PanResponder, Dimensions, StyleSheet, Alert, StatusBar, ActivityIndicator, BackHandler, AppState, Modal, Linking } from 'react-native';
import * as ML from 'expo-media-library/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';

const W = Dimensions.get('window').width;
const TILE = Math.floor((W - 32 - 16) / 3);
const ALB = Math.floor((W - 32 - 12) / 2);
const LIMIT = 2000;
const C = { bg: '#12161b', card: '#1c222a', ink: '#eef1f4', mute: '#97a3b1', keep: '#38c48c', del: '#ff6b61' };

const fmt = t => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Unknown date');
const ts = a => a.creationTime || a.modificationTime || 0;
const sk = id => 'progress:' + id;
const chkColor = at => { const d = (Date.now() - at) / 86400000; return d > 90 ? C.del : d > 30 ? '#f5c542' : C.keep; };
const Chk = ({ item }) => (
  <>
    {item.checked ? <Text style={[s.chk, { color: chkColor(item.checked) }]}>Checked {fmt(item.checked)}</Text> : null}
    {item.fresh ? <Text style={s.fresh}>{item.fresh} new since then</Text> : null}
  </>
);
const ask = (title, msg, buttons) =>
  new Promise(res =>
    Alert.alert(title, msg, buttons.map(b => ({ text: b.text, style: b.style, onPress: () => res(b.v) })), { cancelable: true, onDismiss: () => res('x') })
  );

export default function App() {
  const [screen, setScreen] = useState('albums');
  const [view, setView] = useState('grid');
  const [albums, setAlbums] = useState([]);
  const [msg, setMsg] = useState('Loading albums…');
  const [album, setAlbum] = useState(null);
  const [assets, setAssets] = useState([]);
  const [i, setI] = useState(0);
  const [queue, setQueue] = useState([]);
  const [hist, setHist] = useState([]);
  const [decided, setDecided] = useState({});
  const [excluded, setExcluded] = useState({});
  const [busy, setBusy] = useState(false);
  const [imgMap, setImgMap] = useState({});
  const [moveOpen, setMoveOpen] = useState(false);
  const [errMap, setErrMap] = useState({});
  const pan = useRef(new Animated.Value(0)).current;
  const sc = useRef(new Animated.Value(1)).current;
  const tx = useRef(new Animated.Value(0)).current;
  const ty = useRef(new Animated.Value(0)).current;
  const z = useRef({ s: 1, tx: 0, ty: 0, d0: 0, s0: 1, tx0: 0, ty0: 0, pinched: false, moved: false, lp: null }).current;
  const act = useRef({});
  const screenRef = useRef(screen);
  const flinging = useRef(false);
  const loadingRef = useRef(false);
  const checkedRef = useRef('');
  screenRef.current = screen;

  const loadAlbums = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      let p = await ML.getPermissionsAsync(false, ['photo']);
      if (!p.granted) p = await ML.requestPermissionsAsync(false, ['photo']);
      if (!p.granted) { setMsg('Photo access is needed. Allow it in Android settings, then reopen the app.'); loadingRef.current = false; return; }
      const info = async albumId => {
        const r = await ML.getAssetsAsync({ album: albumId, mediaType: 'photo', first: 1, sortBy: [['creationTime', false]] });
        return { photoCount: r.totalCount, cover: r.assets[0] ? r.assets[0].uri : null };
      };
      const list = await ML.getAlbumsAsync();
      const counted = await Promise.all(list.map(async a => {
        try { return { ...a, ...(await info(a.id)) }; } catch (e) { return { ...a, photoCount: a.assetCount, cover: null }; }
      }));
      const all = await info(undefined);
      const shown = counted.filter(a => a.photoCount > 0).sort((a, b) => a.title.localeCompare(b.title));
      const full = [{ id: 'all', title: 'All photos', ...all }, ...shown];
      let kv = [];
      try { kv = await AsyncStorage.multiGet(full.map(a => 'checked:' + a.id)); } catch (e) {}
      full.forEach((a, n) => {
        const v = kv[n] && kv[n][1];
        let c = null;
        if (v) { try { const j = JSON.parse(v); c = typeof j === 'number' ? { at: j } : j; } catch (e) {} }
        a.checked = c && c.at ? c.at : null;
        a.newest = c && c.newest ? c.newest : null;
      });
      await Promise.all(full.map(async a => {
        if (!a.newest) return;
        try {
          const r = await ML.getAssetsAsync({ album: a.id === 'all' ? undefined : a.id, mediaType: 'photo', first: 1, createdAfter: a.newest });
          a.fresh = r.totalCount;
        } catch (e) {}
      }));
      setAlbums(full);
      setMsg('');
    } catch (e) { setMsg('Error: ' + e.message); }
    loadingRef.current = false;
  }, []);

  function goAlbums() { setScreen('albums'); loadAlbums(); }
  function openReview() { setExcluded({}); setScreen('review'); }
  function quietHelp() {
    Alert.alert('Move photos without prompts', 'On Android 12 or newer, open Settings > Apps > Special app access > Media management apps and allow Photo Swipe Cleaner. The path varies by phone. This also removes Android’s own delete prompt, so the app asks you before deleting.', [
      { text: 'Open app settings', onPress: () => Linking.openSettings() }, { text: 'Close' },
    ]);
  }
  function toggleView() {
    const v = view === 'grid' ? 'list' : 'grid';
    setView(v);
    AsyncStorage.setItem('view', v).catch(() => {});
  }

  useEffect(() => {
    loadAlbums();
    AsyncStorage.getItem('view').then(v => { if (v === 'list' || v === 'grid') setView(v); }).catch(() => {});
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const sc2 = screenRef.current;
      if (sc2 === 'review') { setScreen('swipe'); return true; }
      if (sc2 === 'swipe') { setScreen('albums'); loadAlbums(); return true; }
      return false;
    });
    const app = AppState.addEventListener('change', st => {
      if (st === 'active' && screenRef.current === 'albums') loadAlbums();
    });
    return () => { sub.remove(); app.remove(); };
  }, [loadAlbums]);

  useEffect(() => {
    if (screen === 'albums' || !album) return;
    const a = assets[i];
    const finished = assets.length > 0 && i >= assets.length;
    AsyncStorage.setItem(sk(album.id), JSON.stringify({
      posId: a ? a.id : null, posTime: a ? ts(a) : null, finished, queue: queue.map(x => x.id),
    })).catch(() => {});
    if (finished && hist.length > 0 && checkedRef.current !== album.id) {
      checkedRef.current = album.id;
      const last = assets[assets.length - 1];
      AsyncStorage.setItem('checked:' + album.id, JSON.stringify({ at: Date.now(), newest: last ? (last.creationTime || ts(last)) : 0 })).catch(() => {});
    }
  }, [i, queue, screen, album, assets, hist]);

  function resetZoom() { z.s = 1; z.tx = 0; z.ty = 0; sc.setValue(1); tx.setValue(0); ty.setValue(0); }
  useEffect(() => { resetZoom(); }, [i]); // eslint-disable-line react-hooks/exhaustive-deps

  async function open(al) {
    if (busy) return;
    setBusy(true);
    try {
      let all = [], after;
      for (;;) {
        const r = await ML.getAssetsAsync({ album: al.id === 'all' ? undefined : al.id, mediaType: 'photo', first: 500, after, sortBy: [['creationTime', true]] });
        all = all.concat(r.assets);
        if (!r.hasNextPage) break;
        after = r.endCursor;
      }
      all.sort((a, b) => ts(a) - ts(b) || String(a.filename).localeCompare(String(b.filename)));
      let start = 0, q = [], dm = {}, saved = null;
      try { const raw = await AsyncStorage.getItem(sk(al.id)); if (raw) saved = JSON.parse(raw); } catch (e) {}
      if (saved && (saved.posId || saved.finished || (saved.queue && saved.queue.length))) {
        let idx = saved.finished ? all.length : all.findIndex(a => a.id === saved.posId);
        if (idx < 0 && saved.posTime != null) {
          idx = all.findIndex(a => ts(a) >= saved.posTime);
          if (idx < 0) idx = all.length;
        }
        if (idx < 0) idx = 0;
        const byId = {};
        all.forEach(a => { byId[a.id] = a; });
        const qq = (saved.queue || []).map(id => byId[id]).filter(Boolean);
        const c = await ask(
          'Continue where you left off?',
          `You stopped at photo ${Math.min(idx + 1, all.length)} of ${all.length}. ${qq.length} photos are queued for deletion. Starting over clears that queue.`,
          [{ text: 'Continue', v: 'c' }, { text: 'Start over', v: 'r', style: 'destructive' }, { text: 'Cancel', v: 'x', style: 'cancel' }]
        );
        if (c === 'x') { setBusy(false); return; }
        if (c === 'c') {
          start = idx; q = qq;
          const inQ = {};
          qq.forEach(a => { inQ[a.id] = 1; });
          all.slice(Math.max(0, idx - 3), idx).forEach(a => { dm[a.id] = inQ[a.id] ? 'd' : 'k'; });
        }
      }
      checkedRef.current = '';
      setImgMap({}); setErrMap({}); setDecided(dm); setAlbum(al); setAssets(all); setI(start); setQueue(q); setHist([]); setExcluded({});
      pan.setValue(0); setScreen('swipe');
    } catch (e) { Alert.alert('Could not open album', e.message); }
    setBusy(false);
  }

  function showFull() {
    Alert.alert('Deletion queue is full', 'You can queue at most 2,000 photos. Delete the queue before you continue.', [
      { text: 'Review and delete', onPress: openReview }, { text: 'OK' },
    ]);
  }
  function decide(dir) {
    const a = assets[i];
    if (!a) return;
    if (dir < 0) {
      if (queue.length >= LIMIT) { showFull(); return; }
      setQueue(q => [...q, a]);
      if (queue.length + 1 >= LIMIT) setTimeout(showFull, 300);
    }
    setDecided(m => ({ ...m, [a.id]: dir < 0 ? 'd' : 'k' }));
    setHist(h => [...h, { a, del: dir < 0 }]);
    setI(n => n + 1);
  }
  function undo() {
    if (!hist.length) return;
    const l = hist[hist.length - 1];
    setHist(h => h.slice(0, -1));
    setDecided(m => { const n = { ...m }; delete n[l.a.id]; return n; });
    if (l.del) setQueue(q => q.filter(x => x.id !== l.a.id));
    setI(n => n - 1);
  }
  function springBack() { Animated.spring(pan, { toValue: 0, useNativeDriver: false }).start(); }
  function fling(dir) {
    if (flinging.current) return;
    if (dir < 0 && queue.length >= LIMIT) { showFull(); springBack(); return; }
    flinging.current = true;
    Animated.timing(pan, { toValue: dir * W * 1.2, duration: 180, useNativeDriver: false }).start(() => {
      act.current.decide(dir);
      requestAnimationFrame(() => requestAnimationFrame(() => { pan.setValue(0); flinging.current = false; }));
    });
  }
  async function moveTo(target) {
    const a = assets[i];
    setMoveOpen(false);
    if (!a) return;
    try {
      const ok = await ML.addAssetsToAlbumAsync([a.id], target.id, false);
      if (ok) decide(1);
    } catch (e) { Alert.alert('Not moved', e.message); }
  }
  act.current = { decide, fling, longPress: () => setMoveOpen(true) };

  const resp = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => !flinging.current,
    onPanResponderGrant: () => {
      z.d0 = 0; z.s0 = z.s; z.tx0 = z.tx; z.ty0 = z.ty; z.pinched = false; z.moved = false;
      clearTimeout(z.lp);
      z.lp = setTimeout(() => { if (!z.moved && z.s <= 1.02) act.current.longPress(); }, 600);
    },
    onPanResponderMove: (e, g) => {
      const t = e.nativeEvent.touches;
      if (Math.abs(g.dx) > 8 || Math.abs(g.dy) > 8 || t.length > 1) { z.moved = true; clearTimeout(z.lp); }
      if (t.length >= 2) {
        const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
        if (!z.d0) z.d0 = d;
        z.pinched = true;
        z.s = Math.min(5, Math.max(1, z.s0 * d / z.d0));
        sc.setValue(z.s);
      } else if (z.s > 1.02) {
        z.tx = z.tx0 + g.dx; z.ty = z.ty0 + g.dy;
        tx.setValue(z.tx); ty.setValue(z.ty);
      } else if (!z.pinched) pan.setValue(g.dx);
    },
    onPanResponderRelease: (_, g) => {
      clearTimeout(z.lp);
      if (z.s <= 1.02) {
        resetZoom();
        if (!z.pinched && g.dx > 110) act.current.fling(1);
        else if (!z.pinched && g.dx < -110) act.current.fling(-1);
        else springBack();
      }
    },
    onPanResponderTerminate: () => { clearTimeout(z.lp); springBack(); },
  })).current;

  async function purge() {
    const del = queue.filter(a => !excluded[a.id]);
    if (!del.length) { Alert.alert('Nothing to delete', 'Every queued photo is marked to keep.'); return; }
    const go = await ask('Permanently delete ' + del.length + ' photos?', 'This cannot be undone.', [{ text: 'Delete', v: 'y', style: 'destructive' }, { text: 'Cancel', v: 'x', style: 'cancel' }]);
    if (go !== 'y') return;
    try {
      const ok = await ML.deleteAssetsAsync(del.map(a => a.id));
      if (ok) {
        setQueue([]); setHist([]); setExcluded({}); setScreen('swipe');
        Alert.alert('Deleted', del.length + ' photos were removed.');
      }
    } catch (e) { Alert.alert('Not deleted', e.message); }
  }

  if (screen === 'albums') {
    const grid = view === 'grid';
    return (
      <View style={s.root}>
        <StatusBar barStyle="light-content" />
        <View style={s.top}>
          <Text style={s.h1}>Albums</Text>
          <Pressable onPress={toggleView} style={s.toggle}><Text style={s.link}>{grid ? '☰ List' : '▦ Grid'}</Text></Pressable>
        </View>
        {msg ? <Text style={s.mute}>{msg}</Text> : null}
        <Pressable onPress={quietHelp}><Text style={[s.mute, { marginBottom: 10 }]}>Moving photos asks for confirmation? Tap here.</Text></Pressable>
        {busy ? <ActivityIndicator color={C.ink} style={{ margin: 16 }} /> : null}
        <FlatList
          key={view}
          data={albums}
          numColumns={grid ? 2 : 1}
          columnWrapperStyle={grid ? { gap: 12 } : undefined}
          keyExtractor={a => String(a.id)}
          contentContainerStyle={{ paddingBottom: 56 }}
          renderItem={({ item }) => grid ? (
            <Pressable style={{ width: ALB, marginBottom: 12 }} onPress={() => open(item)}>
              <View style={[s.sq, { width: ALB, height: ALB }]}>
                {item.cover ? <Image source={{ uri: item.cover }} style={{ width: ALB, height: ALB }} /> : null}
              </View>
              <Text style={s.rowT} numberOfLines={1}>{item.title}</Text>
              <Text style={s.mute}>{item.photoCount} photos</Text>
              <Chk item={item} />
            </Pressable>
          ) : (
            <Pressable style={s.row} onPress={() => open(item)}>
              <View style={{ flex: 1 }}>
                <Text style={s.rowT}>{item.title}</Text>
                <Chk item={item} />
              </View>
              <Text style={s.mute}>{item.photoCount}</Text>
            </Pressable>
          )}
        />
      </View>
    );
  }

  if (screen === 'review') {
    const keepN = queue.filter(a => !excluded[a.id]).length;
    return (
      <View style={s.root}>
        <StatusBar barStyle="light-content" />
        <View style={s.top}>
          <Pressable onPress={() => setScreen('swipe')}><Text style={s.link}>‹ Back</Text></Pressable>
          <Text style={s.mute}>Tap a photo to keep it</Text>
        </View>
        <Text style={s.h1}>{keepN} photos to delete</Text>
        <FlatList data={queue} numColumns={3} keyExtractor={a => a.id} style={{ flex: 1 }} renderItem={({ item }) => (
          <Pressable onPress={() => setExcluded(e => ({ ...e, [item.id]: !e[item.id] }))} style={{ margin: 2 }}>
            <Image source={{ uri: item.uri }} style={{ width: TILE, height: TILE, borderRadius: 8, opacity: excluded[item.id] ? 0.3 : 1 }} />
            {excluded[item.id] ? <Text style={s.tileKeep}>KEEP</Text> : null}
          </Pressable>
        )} />
        <View style={{ paddingBottom: 56, paddingTop: 8 }}>
          <Pressable style={[s.btn, { backgroundColor: C.del, alignItems: 'center' }]} onPress={purge}>
            <Text style={s.btnT}>Delete {keepN} photos</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const done = i >= assets.length;
  const cur = assets[i];
  const nxt = assets[i + 1];
  const imgSt = cur ? imgMap[cur.id] || 'loading' : 'loading';
  const rot = pan.interpolate({ inputRange: [-W, 0, W], outputRange: ['-15deg', '0deg', '15deg'] });
  const kOp = pan.interpolate({ inputRange: [0, 110], outputRange: [0, 1], extrapolate: 'clamp' });
  const dOp = pan.interpolate({ inputRange: [-110, 0], outputRange: [1, 0], extrapolate: 'clamp' });
  const strip = [3, 2, 1, 0, -1, -2, -3].map(o => i + o).filter(n => n >= 0 && n < assets.length);

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" />
      <View style={s.top}>
        <Pressable onPress={goAlbums}><Text style={s.link}>‹ Albums</Text></Pressable>
        <Text style={s.mute}>{Math.min(i + 1, assets.length)} / {assets.length}</Text>
        <Pressable onPress={openReview} disabled={!queue.length}>
          <Text style={[s.link, { color: queue.length ? C.del : C.mute }]}>Delete {queue.length}</Text>
        </Pressable>
      </View>
      {done ? (
        <View style={s.center}>
          <Text style={s.h1}>{assets.length ? 'Album finished' : 'No photos here'}</Text>
          <Text style={s.mute}>{queue.length} photos are waiting to be deleted.</Text>
          {queue.length ? (
            <Pressable style={[s.btn, { backgroundColor: C.del }]} onPress={openReview}><Text style={s.btnT}>Review and delete {queue.length}</Text></Pressable>
          ) : null}
          <Pressable style={s.btn} onPress={undo}><Text style={s.btnT}>Undo last</Text></Pressable>
        </View>
      ) : (
        <>
          <View style={s.stack}>
            {nxt ? (
              <View style={[s.card, s.under]}>
                <Image key={nxt.id} source={{ uri: nxt.uri }} style={s.img} resizeMode="contain" />
              </View>
            ) : null}
            <Animated.View {...resp.panHandlers} style={[s.card, { transform: [{ translateX: pan }, { rotate: rot }] }]}>
              <Animated.View style={{ flex: 1, transform: [{ translateX: tx }, { translateY: ty }, { scale: sc }] }}>
                <Image
                  key={cur.id}
                  source={{ uri: cur.uri }}
                  style={s.img}
                  resizeMode="contain"
                  onLoad={() => setImgMap(m => ({ ...m, [cur.id]: 'ok' }))}
                  onError={e => {
                    setImgMap(m => ({ ...m, [cur.id]: 'err' }));
                    setErrMap(m => ({ ...m, [cur.id]: String((e && e.nativeEvent && e.nativeEvent.error) || 'unknown error') }));
                  }}
                />
              </Animated.View>
              {imgSt === 'loading' ? <ActivityIndicator color={C.mute} size="large" style={s.spin} pointerEvents="none" /> : null}
              {imgSt === 'err' ? (
                <View style={s.spin} pointerEvents="none">
                  <Text style={s.errT}>Can't load this photo</Text>
                  <Text style={s.mute}>It may be missing or damaged.</Text>
                  <Text style={[s.mute, { marginTop: 8 }]}>Swipe left to delete it, right to skip it.</Text>
                  <Text style={[s.mute, { marginTop: 8, textAlign: 'center', paddingHorizontal: 16 }]}>Reason: {errMap[cur.id]}</Text>
                </View>
              ) : null}
              <Animated.Text style={[s.stamp, { left: 16, color: C.keep, opacity: kOp }]}>KEEP</Animated.Text>
              <Animated.Text style={[s.stamp, { right: 16, color: C.del, opacity: dOp }]}>DELETE</Animated.Text>
            </Animated.View>
          </View>
          <View style={s.strip}>
            {strip.map(n => {
              const a = assets[n];
              const st = n < i ? decided[a.id] : null;
              return (
                <View key={a.id} style={[s.th, n === i && s.thCur]}>
                  <Image source={{ uri: a.uri }} style={s.thImg} />
                  {st ? <View style={[s.tint, { backgroundColor: st === 'd' ? 'rgba(214,69,61,0.6)' : 'rgba(31,157,107,0.55)' }]} /> : null}
                </View>
              );
            })}
          </View>
          <Text style={s.date}>{fmt(ts(cur))}</Text>
          <Text style={s.name} numberOfLines={1}>{cur.filename}</Text>
          <View style={s.acts}>
            <Pressable style={[s.round, { borderColor: C.del }]} onPress={() => fling(-1)}><Text style={[s.rt, { color: C.del }]}>✕</Text></Pressable>
            <Pressable style={[s.round, s.small]} onPress={undo}><Text style={[s.rt, { color: C.ink, fontSize: 20 }]}>↺</Text></Pressable>
            <Pressable style={[s.round, { borderColor: C.keep }]} onPress={() => fling(1)}><Text style={[s.rt, { color: C.keep }]}>✓</Text></Pressable>
          </View>
          <Text style={[s.mute, { textAlign: 'center', paddingBottom: 56 }]}>Swipe left to queue, pinch to zoom, hold to move.</Text>
        </>
      )}
      <Modal visible={moveOpen} transparent animationType="slide" onRequestClose={() => setMoveOpen(false)}>
        <View style={s.modalBg}>
          <View style={s.sheet}>
            <Text style={s.h1}>Move this photo to…</Text>
            <FlatList
              data={albums.filter(a => a.id !== 'all' && (!album || a.id !== album.id))}
              keyExtractor={a => String(a.id)}
              renderItem={({ item }) => (
                <Pressable style={s.row} onPress={() => moveTo(item)}>
                  <Text style={s.rowT}>{item.title}</Text>
                </Pressable>
              )}
            />
            <Pressable style={[s.btn, { alignItems: 'center', marginBottom: 40 }]} onPress={() => setMoveOpen(false)}><Text style={s.btnT}>Cancel</Text></Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg, paddingTop: (StatusBar.currentHeight || 24) + 8, paddingHorizontal: 16 },
  h1: { color: C.ink, fontSize: 28, fontWeight: '700', marginBottom: 12 },
  mute: { color: C.mute, fontSize: 14 },
  chk: { color: C.keep, fontSize: 13, marginTop: 2 },
  fresh: { color: '#8ab4ff', fontSize: 13, marginTop: 2 },
  row: { backgroundColor: C.card, borderRadius: 12, padding: 16, marginBottom: 8, flexDirection: 'row', justifyContent: 'space-between' },
  rowT: { color: C.ink, fontSize: 16, marginTop: 6 },
  sq: { backgroundColor: C.card, borderRadius: 14, overflow: 'hidden' },
  toggle: { paddingVertical: 6, paddingHorizontal: 10, backgroundColor: C.card, borderRadius: 10, marginBottom: 12 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  link: { color: C.ink, fontSize: 16, fontWeight: '600' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  stack: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { width: W - 32, height: '96%', backgroundColor: C.card, borderRadius: 18, overflow: 'hidden' },
  under: { position: 'absolute', top: '2%' },
  img: { width: '100%', height: '100%' },
  spin: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' },
  errT: { color: C.ink, fontSize: 18, fontWeight: '600', marginBottom: 4 },
  stamp: { position: 'absolute', top: 20, fontSize: 28, fontWeight: '800', borderWidth: 4, borderRadius: 10, paddingHorizontal: 10 },
  strip: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 8 },
  th: { width: 40, height: 40, borderRadius: 6, overflow: 'hidden', borderWidth: 2, borderColor: 'transparent', backgroundColor: C.card },
  thCur: { borderColor: C.ink },
  thImg: { width: '100%', height: '100%' },
  tint: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 },
  date: { color: C.ink, textAlign: 'center', fontSize: 17, fontWeight: '600', marginTop: 8 },
  name: { color: C.mute, textAlign: 'center', fontSize: 13, marginTop: 2 },
  acts: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 20, paddingVertical: 10 },
  round: { width: 64, height: 64, borderRadius: 32, borderWidth: 2, borderColor: C.mute, alignItems: 'center', justifyContent: 'center' },
  small: { width: 48, height: 48, borderRadius: 24 },
  rt: { fontSize: 26, fontWeight: '700' },
  btn: { backgroundColor: C.card, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 24, marginTop: 14 },
  btnT: { color: C.ink, fontSize: 16, fontWeight: '600' },
  tileKeep: { position: 'absolute', top: TILE / 2 - 10, left: 0, right: 0, textAlign: 'center', color: C.keep, fontWeight: '800', fontSize: 16 },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, maxHeight: '75%' },
});
