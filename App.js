import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Image, Pressable, FlatList, Animated, PanResponder, Dimensions, StyleSheet, Alert, StatusBar, ActivityIndicator, BackHandler, AppState } from 'react-native';
import * as ML from 'expo-media-library/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';

const W = Dimensions.get('window').width;
const TILE = Math.floor((W - 32 - 16) / 3);
const C = { bg: '#12161b', card: '#1c222a', ink: '#eef1f4', mute: '#97a3b1', keep: '#38c48c', del: '#ff6b61' };

const fmt = t => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Unknown date');
const sk = id => 'progress:' + id;
const ask = (title, msg, buttons) =>
  new Promise(res =>
    Alert.alert(title, msg, buttons.map(b => ({ text: b.text, style: b.style, onPress: () => res(b.v) })), { cancelable: true, onDismiss: () => res('x') })
  );

export default function App() {
  const [screen, setScreen] = useState('albums');
  const [albums, setAlbums] = useState([]);
  const [msg, setMsg] = useState('Loading albums…');
  const [album, setAlbum] = useState(null);
  const [assets, setAssets] = useState([]);
  const [i, setI] = useState(0);
  const [queue, setQueue] = useState([]);
  const [hist, setHist] = useState([]);
  const [excluded, setExcluded] = useState({});
  const [busy, setBusy] = useState(false);
  const [imgMap, setImgMap] = useState({});
  const pan = useRef(new Animated.Value(0)).current;
  const act = useRef({});
  const screenRef = useRef(screen);
  const flinging = useRef(false);
  const loadingRef = useRef(false);
  screenRef.current = screen;

  const loadAlbums = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      let p = await ML.getPermissionsAsync(false, ['photo']);
      if (!p.granted) p = await ML.requestPermissionsAsync(false, ['photo']);
      if (!p.granted) { setMsg('Photo access is needed. Allow it in Android settings, then reopen the app.'); return; }
      const list = await ML.getAlbumsAsync();
      const counted = await Promise.all(list.map(async a => {
        try {
          const r = await ML.getAssetsAsync({ album: a.id, mediaType: 'photo', first: 1 });
          return { ...a, photoCount: r.totalCount };
        } catch (e) { return { ...a, photoCount: a.assetCount }; }
      }));
      const all = await ML.getAssetsAsync({ mediaType: 'photo', first: 1 });
      const shown = counted.filter(a => a.photoCount > 0).sort((a, b) => a.title.localeCompare(b.title));
      setAlbums([{ id: 'all', title: 'All photos', photoCount: all.totalCount }, ...shown]);
      setMsg('');
    } catch (e) { setMsg('Error: ' + e.message); }
    loadingRef.current = false;
  }, []);

  function goAlbums() { setScreen('albums'); loadAlbums(); }

  useEffect(() => {
    loadAlbums();
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const sc = screenRef.current;
      if (sc === 'review') { setScreen('swipe'); return true; }
      if (sc === 'swipe') { setScreen('albums'); loadAlbums(); return true; }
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
    AsyncStorage.setItem(sk(album.id), JSON.stringify({
      posId: a ? a.id : null,
      posTime: a ? a.creationTime : null,
      finished: assets.length > 0 && i >= assets.length,
      queue: queue.map(x => x.id),
    })).catch(() => {});
  }, [i, queue, screen, album, assets]);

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
      all.sort((a, b) => a.creationTime - b.creationTime);
      let start = 0, q = [], saved = null;
      try { const raw = await AsyncStorage.getItem(sk(al.id)); if (raw) saved = JSON.parse(raw); } catch (e) {}
      if (saved && (saved.posId || saved.finished || (saved.queue && saved.queue.length))) {
        let idx = saved.finished ? all.length : all.findIndex(a => a.id === saved.posId);
        if (idx < 0 && saved.posTime != null) {
          idx = all.findIndex(a => a.creationTime >= saved.posTime);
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
        if (c === 'c') { start = idx; q = qq; }
      }
      setImgMap({}); setAlbum(al); setAssets(all); setI(start); setQueue(q); setHist([]); setExcluded({});
      pan.setValue(0); setScreen('swipe');
    } catch (e) { Alert.alert('Could not open album', e.message); }
    setBusy(false);
  }

  function decide(dir) {
    const a = assets[i];
    if (!a) return;
    if (dir < 0) setQueue(q => [...q, a]);
    setHist(h => [...h, { a, del: dir < 0 }]);
    setI(n => n + 1);
  }
  function undo() {
    if (!hist.length) return;
    const l = hist[hist.length - 1];
    setHist(h => h.slice(0, -1));
    if (l.del) setQueue(q => q.filter(x => x.id !== l.a.id));
    setI(n => n - 1);
  }
  function fling(dir) {
    if (flinging.current) return;
    flinging.current = true;
    Animated.timing(pan, { toValue: dir * W * 1.2, duration: 180, useNativeDriver: false }).start(() => {
      act.current.decide(dir);
      requestAnimationFrame(() => requestAnimationFrame(() => { pan.setValue(0); flinging.current = false; }));
    });
  }
  act.current = { decide, fling };

  const resp = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => !flinging.current,
    onPanResponderMove: (_, g) => pan.setValue(g.dx),
    onPanResponderRelease: (_, g) => {
      if (g.dx > 110) act.current.fling(1);
      else if (g.dx < -110) act.current.fling(-1);
      else Animated.spring(pan, { toValue: 0, useNativeDriver: false }).start();
    },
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
    return (
      <View style={s.root}>
        <StatusBar barStyle="light-content" />
        <Text style={s.h1}>Choose an album</Text>
        {msg ? <Text style={s.mute}>{msg}</Text> : null}
        {busy ? <ActivityIndicator color={C.ink} style={{ margin: 16 }} /> : null}
        <FlatList data={albums} keyExtractor={a => String(a.id)} contentContainerStyle={{ paddingBottom: 56 }} renderItem={({ item }) => (
          <Pressable style={s.row} onPress={() => open(item)}>
            <Text style={s.rowT}>{item.title}</Text>
            <Text style={s.mute}>{item.photoCount}</Text>
          </Pressable>
        )} />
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
  const imgSt = cur ? imgMap[cur.id] || 'loading' : 'loading';
  const nxt = assets[i + 1];
  const rot = pan.interpolate({ inputRange: [-W, 0, W], outputRange: ['-15deg', '0deg', '15deg'] });
  const kOp = pan.interpolate({ inputRange: [0, 110], outputRange: [0, 1], extrapolate: 'clamp' });
  const dOp = pan.interpolate({ inputRange: [-110, 0], outputRange: [1, 0], extrapolate: 'clamp' });
  const openReview = () => { setExcluded({}); setScreen('review'); };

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
              <Image
                key={cur.id}
                source={{ uri: cur.uri }}
                style={s.img}
                resizeMode="contain"
                onLoad={() => setImgMap(m => ({ ...m, [cur.id]: 'ok' }))}
                onError={() => setImgMap(m => ({ ...m, [cur.id]: 'err' }))}
              />
              {imgSt === 'loading' ? <ActivityIndicator color={C.mute} size="large" style={s.spin} /> : null}
              {imgSt === 'err' ? (
                <View style={s.spin}>
                  <Text style={s.errT}>Can't load this photo</Text>
                  <Text style={s.mute}>It may be missing or damaged.</Text>
                  <Text style={[s.mute, { marginTop: 8 }]}>Swipe left to delete it, right to skip it.</Text>
                </View>
              ) : null}
              <Animated.Text style={[s.stamp, { left: 16, color: C.keep, opacity: kOp }]}>KEEP</Animated.Text>
              <Animated.Text style={[s.stamp, { right: 16, color: C.del, opacity: dOp }]}>DELETE</Animated.Text>
            </Animated.View>
          </View>
          <Text style={s.date}>{fmt(cur.creationTime)}</Text>
          <Text style={s.name} numberOfLines={1}>{cur.filename}</Text>
          <View style={s.acts}>
            <Pressable style={[s.round, { borderColor: C.del }]} onPress={() => fling(-1)}><Text style={[s.rt, { color: C.del }]}>✕</Text></Pressable>
            <Pressable style={[s.round, s.small]} onPress={undo}><Text style={[s.rt, { color: C.ink, fontSize: 20 }]}>↺</Text></Pressable>
            <Pressable style={[s.round, { borderColor: C.keep }]} onPress={() => fling(1)}><Text style={[s.rt, { color: C.keep }]}>✓</Text></Pressable>
          </View>
          <Text style={[s.mute, { textAlign: 'center', paddingBottom: 56 }]}>Swipe left to queue for deletion. Tap Delete to review.</Text>
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg, paddingTop: (StatusBar.currentHeight || 24) + 8, paddingHorizontal: 16 },
  h1: { color: C.ink, fontSize: 28, fontWeight: '700', marginBottom: 12 },
  mute: { color: C.mute, fontSize: 14 },
  row: { backgroundColor: C.card, borderRadius: 12, padding: 16, marginBottom: 8, flexDirection: 'row', justifyContent: 'space-between' },
  rowT: { color: C.ink, fontSize: 17 },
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
  date: { color: C.ink, textAlign: 'center', fontSize: 17, fontWeight: '600', marginTop: 8 },
  name: { color: C.mute, textAlign: 'center', fontSize: 13, marginTop: 2 },
  acts: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 20, paddingVertical: 10 },
  round: { width: 64, height: 64, borderRadius: 32, borderWidth: 2, borderColor: C.mute, alignItems: 'center', justifyContent: 'center' },
  small: { width: 48, height: 48, borderRadius: 24 },
  rt: { fontSize: 26, fontWeight: '700' },
  btn: { backgroundColor: C.card, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 24, marginTop: 14 },
  btnT: { color: C.ink, fontSize: 16, fontWeight: '600' },
  tileKeep: { position: 'absolute', top: TILE / 2 - 10, left: 0, right: 0, textAlign: 'center', color: C.keep, fontWeight: '800', fontSize: 16 },
});
