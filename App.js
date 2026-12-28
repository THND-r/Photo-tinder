import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Image, Pressable, FlatList, Animated, PanResponder, Dimensions, StyleSheet, Alert, StatusBar, ActivityIndicator, BackHandler, AppState, Modal, TextInput } from 'react-native';
import * as ML from 'expo-media-library/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';

const W = Dimensions.get('window').width;
const TILE = Math.floor((W - 32 - 16) / 3);
const ALB = Math.floor((W - 32 - 12) / 2);
const LIMIT = 2000;
const MOVE_LIMIT = 500;
const H = Dimensions.get('window').height;
const C = { bg: '#12161b', card: '#1c222a', ink: '#eef1f4', mute: '#97a3b1', keep: '#38c48c', del: '#ff6b61' };

const fmt = t => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Unknown date');
const ts = a => a.creationTime || a.modificationTime || 0;
const sk = id => 'progress:' + id;
const pkey = al => sk(al.id + (al.recent ? ':30d' : ''));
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
  const [mode, setMode] = useState('delete');
  const [moveSel, setMoveSel] = useState([]);
  const [moveItems, setMoveItems] = useState([]);
  const [nameOpen, setNameOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const pan = useRef(new Animated.Value(0)).current;
  const sc = useRef(new Animated.Value(1)).current;
  const tx = useRef(new Animated.Value(0)).current;
  const ty = useRef(new Animated.Value(0)).current;
  const py = useRef(new Animated.Value(0)).current;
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
        a.snap = !!(c && c.snap);
      });
      await Promise.all(full.map(async a => {
        if (!a.newest || a.snap) return;
        try {
          const r = await ML.getAssetsAsync({ album: a.id === 'all' ? undefined : a.id, mediaType: 'photo', first: 1, createdAfter: a.newest });
          a.fresh = r.totalCount;
        } catch (e) {}
      }));
      setAlbums(full);
      setMsg('');
      countFresh(full);
    } catch (e) { setMsg('Error: ' + e.message); }
    loadingRef.current = false;
  }, []);

  async function countFresh(list) {
    for (const a of list) {
      if (!a.checked || !a.snap) continue;
      try {
        const raw = await AsyncStorage.getItem('seen:' + a.id);
        if (!raw) continue;
        const seen = new Set(JSON.parse(raw));
        let n = 0, after;
        for (;;) {
          const r = await ML.getAssetsAsync({ album: a.id === 'all' ? undefined : a.id, mediaType: 'photo', first: 1000, after });
          r.assets.forEach(x => { if (!seen.has(x.id)) n++; });
          if (!r.hasNextPage) break;
          after = r.endCursor;
        }
        setAlbums(prev => prev.map(p => (p.id === a.id ? { ...p, fresh: n } : p)));
      } catch (e) {}
    }
  }

  function goAlbums() { setScreen('albums'); loadAlbums(); }
  function openReview() { setExcluded({}); setScreen('review'); }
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
    AsyncStorage.setItem(pkey(album), JSON.stringify({
      posId: a ? a.id : null, posTime: a ? ts(a) : null, finished, queue: queue.map(x => x.id), moveQ: moveSel.map(x => x.id),
    })).catch(() => {});
    if (finished && !album.recent && hist.length > 0 && checkedRef.current !== album.id) {
      checkedRef.current = album.id;
      const last = assets[assets.length - 1];
      AsyncStorage.setItem('checked:' + album.id, JSON.stringify({ at: Date.now(), newest: last ? (last.creationTime || ts(last)) : 0, snap: true })).catch(() => {});
      AsyncStorage.setItem('seen:' + album.id, JSON.stringify(assets.map(x => x.id))).catch(() => {});
    }
  }, [i, queue, screen, album, assets, hist, moveSel]);

  function resetZoom() { z.s = 1; z.tx = 0; z.ty = 0; sc.setValue(1); tx.setValue(0); ty.setValue(0); }
  useEffect(() => { resetZoom(); }, [i]); // eslint-disable-line react-hooks/exhaustive-deps

  async function fetchAll(al, since) {
    let all = [], after;
    for (;;) {
      const r = await ML.getAssetsAsync({ album: al.id === 'all' ? undefined : al.id, mediaType: 'photo', first: 500, after, sortBy: [['creationTime', true]], ...(since ? { createdAfter: since } : {}) });
      all = all.concat(r.assets);
      if (!r.hasNextPage) break;
      after = r.endCursor;
    }
    all.sort((a, b) => ts(a) - ts(b) || String(a.filename).localeCompare(String(b.filename)));
    return since ? all.filter(a => ts(a) >= since) : all;
  }
  function albumMenu(al) {
    Alert.alert(al.title, undefined, [
      { text: 'Mark as checked', onPress: () => markChecked(al) },
      { text: 'Review last 30 days', onPress: () => open({ ...al, recent: true }) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }
  async function markChecked(al) {
    if (busy) return;
    setBusy(true);
    try {
      const all = await fetchAll(al);
      let queueIds = [], moveIds = [];
      try { const raw = await AsyncStorage.getItem(sk(al.id)); if (raw) { const sv = JSON.parse(raw); queueIds = sv.queue || []; moveIds = sv.moveQ || []; } } catch (e) {}
      const last = all[all.length - 1];
      await AsyncStorage.setItem(sk(al.id), JSON.stringify({ posId: null, posTime: null, finished: true, queue: queueIds, moveQ: moveIds }));
      await AsyncStorage.setItem('checked:' + al.id, JSON.stringify({ at: Date.now(), newest: last ? (last.creationTime || ts(last)) : 0, snap: true }));
      await AsyncStorage.setItem('seen:' + al.id, JSON.stringify(all.map(x => x.id)));
      await loadAlbums();
    } catch (e) { Alert.alert('Could not mark as checked', e.message); }
    setBusy(false);
  }

  async function open(al) {
    if (busy) return;
    setBusy(true);
    try {
      const all = await fetchAll(al, al.recent ? Date.now() - 30 * 86400000 : 0);
      if (al.recent && !all.length) { Alert.alert('No photos', 'There are no photos from the last 30 days in this album.'); setBusy(false); return; }
      let start = 0, q = [], mq = [], dm = {}, saved = null;
      try { const raw = await AsyncStorage.getItem(pkey(al)); if (raw) saved = JSON.parse(raw); } catch (e) {}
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
        let msgTxt = `You stopped at photo ${Math.min(idx + 1, all.length)} of ${all.length}. ${qq.length} photos are queued for deletion. Starting over clears that queue.`;
        if (saved.finished && !al.recent) {
          let seen = null, newestAt = null;
          try { const r = await AsyncStorage.getItem('seen:' + al.id); if (r) seen = new Set(JSON.parse(r)); } catch (e) {}
          if (!seen) {
            try { const r = await AsyncStorage.getItem('checked:' + al.id); if (r) { const j = JSON.parse(r); if (j && j.newest) newestAt = j.newest; } } catch (e) {}
          }
          const isNew = a => (seen ? !seen.has(a.id) : newestAt != null && (a.creationTime || ts(a)) > newestAt);
          const nNew = all.filter(isNew).length;
          if (nNew > 0) {
            idx = all.findIndex(isNew);
            msgTxt = `${nNew} new ${nNew === 1 ? 'photo' : 'photos'} since you last finished. Continue starts at the first new one (photo ${idx + 1} of ${all.length}). ${qq.length} photos are queued for deletion. Starting over clears that queue.`;
          }
        }
        const c = await ask(
          'Continue where you left off?',
          msgTxt,
          [{ text: 'Continue', v: 'c' }, { text: 'Start over', v: 'r', style: 'destructive' }, { text: 'Cancel', v: 'x', style: 'cancel' }]
        );
        if (c === 'x') { setBusy(false); return; }
        if (c === 'c') {
          start = idx; q = qq;
          mq = (saved.moveQ || []).map(id => byId[id]).filter(Boolean);
          const inQ = {}, inM = {};
          qq.forEach(a => { inQ[a.id] = 1; });
          mq.forEach(a => { inM[a.id] = 1; });
          all.slice(Math.max(0, idx - 3), idx).forEach(a => { dm[a.id] = inQ[a.id] ? 'd' : inM[a.id] ? 's' : 'k'; });
        }
      }
      checkedRef.current = '';
      setMode('delete'); setMoveSel(mq); setImgMap({}); setErrMap({}); setDecided(dm); setAlbum(al); setAssets(all); setI(start); setQueue(q); setHist([]); setExcluded({});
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
    const move = mode === 'move';
    const action = !move ? (dir > 0 ? 'keep' : 'del') : dir === 'u' ? 'del' : dir > 0 ? 'sel' : 'skip';
    if (action === 'del') {
      if (queue.length >= LIMIT) { showFull(); return; }
      setQueue(q => [...q, a]);
      if (queue.length + 1 >= LIMIT) setTimeout(showFull, 300);
    }
    if (action === 'sel') {
      if (moveSel.length >= MOVE_LIMIT) { Alert.alert('Move selection is full', 'You can select at most ' + MOVE_LIMIT + ' photos. Move them before you continue.'); return; }
      setMoveSel(m => [...m, a]);
    }
    setDecided(m => ({ ...m, [a.id]: { del: 'd', sel: 's', keep: 'k', skip: 'p' }[action] }));
    setHist(h => [...h, { a, action }]);
    setI(n => n + 1);
  }
  function undo() {
    if (!hist.length) return;
    const l = hist[hist.length - 1];
    setHist(h => h.slice(0, -1));
    setDecided(m => { const n = { ...m }; delete n[l.a.id]; return n; });
    if (l.action === 'del') setQueue(q => q.filter(x => x.id !== l.a.id));
    if (l.action === 'sel') setMoveSel(m => m.filter(x => x.id !== l.a.id));
    setI(n => n - 1);
  }
  function springBack() {
    Animated.spring(pan, { toValue: 0, useNativeDriver: false }).start();
    Animated.spring(py, { toValue: 0, useNativeDriver: false }).start();
  }
  function fling(dir) {
    if (flinging.current) return;
    const move = mode === 'move';
    const willDelete = move ? dir === 'u' : dir < 0;
    if (willDelete && queue.length >= LIMIT) { showFull(); springBack(); return; }
    if (move && dir !== 'u' && dir > 0 && moveSel.length >= MOVE_LIMIT) {
      Alert.alert('Move selection is full', 'You can select at most ' + MOVE_LIMIT + ' photos. Move them before you continue.');
      springBack();
      return;
    }
    flinging.current = true;
    const anim = dir === 'u'
      ? Animated.timing(py, { toValue: -H * 1.2, duration: 180, useNativeDriver: false })
      : Animated.timing(pan, { toValue: dir * W * 1.2, duration: 180, useNativeDriver: false });
    anim.start(() => {
      act.current.decide(dir);
      requestAnimationFrame(() => requestAnimationFrame(() => { pan.setValue(0); py.setValue(0); flinging.current = false; }));
    });
  }
  function openMove(items) {
    if (!items.length) return;
    setMoveItems(items);
    setMoveOpen(true);
  }
  function pickAlbum(item) {
    if (item.id === '__new') { setMoveOpen(false); setNewName(''); setNameOpen(true); } else doMove(item);
  }
  async function doMove(target, name) {
    const items = moveItems;
    setMoveOpen(false);
    setNameOpen(false);
    if (!items.length) return;
    try {
      let al = target, rest = items;
      if (name) { al = await ML.createAlbumAsync(name, items[0].id, false); rest = items.slice(1); }
      let ok = true;
      if (rest.length) ok = await ML.addAssetsToAlbumAsync(rest.map(x => x.id), al.id, false);
      if (!ok) return;
      if (items.length === 1 && assets[i] && items[0].id === assets[i].id) decide(mode === 'move' ? -1 : 1);
      else {
        const ids = {};
        items.forEach(x => { ids[x.id] = 1; });
        setMoveSel(m => m.filter(x => !ids[x.id]));
      }
    } catch (e) { Alert.alert('Not moved', e.message); }
  }
  act.current = { decide, fling, mode, longPress: () => openMove(assets[i] ? [assets[i]] : []) };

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
      } else if (!z.pinched) {
        pan.setValue(g.dx);
        if (act.current.mode === 'move') py.setValue(Math.min(0, g.dy));
      }
    },
    onPanResponderRelease: (_, g) => {
      clearTimeout(z.lp);
      if (z.s <= 1.02) {
        resetZoom();
        if (!z.pinched && act.current.mode === 'move' && g.dy < -110 && Math.abs(g.dy) > Math.abs(g.dx)) act.current.fling('u');
        else if (!z.pinched && g.dx > 110) act.current.fling(1);
        else if (!z.pinched && g.dx < -110) act.current.fling(-1);
        else springBack();
      }
    },
    onPanResponderTerminate: () => { clearTimeout(z.lp); springBack(); },
  })).current;

  async function purge() {
    const del = queue.filter(a => !excluded[a.id]);
    if (!del.length) { Alert.alert('Nothing to delete', 'Every queued photo is marked to keep.'); return; }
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
        {busy ? <ActivityIndicator color={C.ink} style={{ margin: 16 }} /> : null}
        <FlatList
          key={view}
          data={albums}
          numColumns={grid ? 2 : 1}
          columnWrapperStyle={grid ? { gap: 12 } : undefined}
          keyExtractor={a => String(a.id)}
          contentContainerStyle={{ paddingBottom: 56 }}
          renderItem={({ item }) => grid ? (
            <Pressable style={{ width: ALB, marginBottom: 12 }} onPress={() => open(item)} onLongPress={() => albumMenu(item)}>
              <View style={[s.sq, { width: ALB, height: ALB }]}>
                {item.cover ? <Image source={{ uri: item.cover }} style={{ width: ALB, height: ALB }} /> : null}
              </View>
              <Text style={s.rowT} numberOfLines={1}>{item.title}</Text>
              <Text style={s.mute}>{item.photoCount} photos</Text>
              <Chk item={item} />
            </Pressable>
          ) : (
            <Pressable style={s.row} onPress={() => open(item)} onLongPress={() => albumMenu(item)}>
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
  const uOp = py.interpolate({ inputRange: [-110, 0], outputRange: [1, 0], extrapolate: 'clamp' });
  const dOp = pan.interpolate({ inputRange: [-110, 0], outputRange: [1, 0], extrapolate: 'clamp' });
  const strip = [3, 2, 1, 0, -1, -2, -3].map(o => i + o).filter(n => n >= 0 && n < assets.length);

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" />
      <View style={s.top}>
        <Pressable onPress={goAlbums}><Text style={s.link}>‹ Albums</Text></Pressable>
        <Text style={s.mute}>{Math.min(i + 1, assets.length)} / {assets.length}{album && album.recent ? ' · 30 days' : ''}</Text>
        <Pressable onPress={openReview} disabled={!queue.length}>
          <Text style={[s.link, { color: queue.length ? C.del : C.mute }]}>Delete {queue.length}</Text>
        </Pressable>
      </View>
      {!done ? (
        <View style={s.top}>
          <Pressable style={s.toggle} onPress={() => setMode(m => (m === 'move' ? 'delete' : 'move'))}><Text style={s.link}>{mode === 'move' ? 'Move mode' : 'Delete mode'} ⇄</Text></Pressable>
          {mode === 'move' ? (
            <Pressable style={s.toggle} onPress={() => openMove(moveSel)} disabled={!moveSel.length}>
              <Text style={[s.link, { color: moveSel.length ? '#8ab4ff' : C.mute }]}>Move {moveSel.length}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {done ? (
        <View style={s.center}>
          <Text style={s.h1}>{assets.length ? 'Album finished' : 'No photos here'}</Text>
          <Text style={s.mute}>{queue.length} photos are waiting to be deleted.</Text>
          {queue.length ? (
            <Pressable style={[s.btn, { backgroundColor: C.del }]} onPress={openReview}><Text style={s.btnT}>Review and delete {queue.length}</Text></Pressable>
          ) : null}
          {moveSel.length ? (
            <Pressable style={[s.btn, { backgroundColor: '#2b4a7a' }]} onPress={() => openMove(moveSel)}><Text style={s.btnT}>Move {moveSel.length} selected</Text></Pressable>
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
            <Animated.View {...resp.panHandlers} style={[s.card, { transform: [{ translateX: pan }, { translateY: py }, { rotate: rot }] }]}>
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
              <Animated.Text style={[s.stamp, { left: 16, color: mode === 'move' ? '#8ab4ff' : C.keep, opacity: kOp }]}>{mode === 'move' ? 'SELECT' : 'KEEP'}</Animated.Text>
              <Animated.Text style={[s.stamp, { right: 16, color: mode === 'move' ? C.mute : C.del, opacity: dOp }]}>{mode === 'move' ? 'SKIP' : 'DELETE'}</Animated.Text>
              {mode === 'move' ? <Animated.Text style={[s.stamp, { alignSelf: 'center', top: 60, color: C.del, opacity: uOp }]}>DELETE</Animated.Text> : null}
            </Animated.View>
          </View>
          <View style={s.strip}>
            {strip.map(n => {
              const a = assets[n];
              const st = n < i ? decided[a.id] : null;
              const tintC = { d: 'rgba(214,69,61,0.6)', k: 'rgba(31,157,107,0.55)', s: 'rgba(138,180,255,0.6)' }[st];
              return (
                <View key={a.id} style={[s.th, n === i && s.thCur]}>
                  <Image source={{ uri: a.uri }} style={s.thImg} />
                  {tintC ? <View style={[s.tint, { backgroundColor: tintC }]} /> : null}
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
          <Text style={[s.mute, { textAlign: 'center', paddingBottom: 56 }]}>{mode === 'move' ? 'Right: select · Left: skip · Up: delete · Hold: move this photo' : 'Swipe left to queue, pinch to zoom, hold to move.'}</Text>
        </>
      )}
      <Modal visible={moveOpen} transparent animationType="slide" onRequestClose={() => setMoveOpen(false)}>
        <View style={s.modalBg}>
          <View style={s.sheet}>
            <Text style={s.h1}>Move {moveItems.length} {moveItems.length === 1 ? 'photo' : 'photos'} to…</Text>
            <FlatList
              data={[{ id: '__new', title: '＋ New album…' }, ...albums.filter(a => a.id !== 'all' && (!album || a.id !== album.id))]}
              keyExtractor={a => String(a.id)}
              renderItem={({ item }) => (
                <Pressable style={s.row} onPress={() => pickAlbum(item)}>
                  <Text style={s.rowT}>{item.title}</Text>
                </Pressable>
              )}
            />
            <Pressable style={[s.btn, { alignItems: 'center', marginBottom: 40 }]} onPress={() => setMoveOpen(false)}><Text style={s.btnT}>Cancel</Text></Pressable>
          </View>
        </View>
      </Modal>
      <Modal visible={nameOpen} transparent animationType="fade" onRequestClose={() => setNameOpen(false)}>
        <View style={[s.modalBg, { justifyContent: 'center', padding: 24 }]}>
          <View style={s.sheet}>
            <Text style={s.h1}>New album</Text>
            <TextInput value={newName} onChangeText={setNewName} placeholder="Album name" placeholderTextColor={C.mute} style={s.input} autoFocus />
            <Pressable style={[s.btn, { alignItems: 'center' }]} onPress={() => { const n = newName.trim(); if (n) doMove(null, n); }}><Text style={s.btnT}>Create and move</Text></Pressable>
            <Pressable style={[s.btn, { alignItems: 'center' }]} onPress={() => setNameOpen(false)}><Text style={s.btnT}>Cancel</Text></Pressable>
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
  input: { backgroundColor: C.card, color: C.ink, borderRadius: 12, padding: 12, fontSize: 16, marginBottom: 8 },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, maxHeight: '75%' },
});
