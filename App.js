import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Image, Pressable, FlatList, Animated, PanResponder, Dimensions, StyleSheet, Alert, StatusBar, ActivityIndicator } from 'react-native';
import * as ML from 'expo-media-library/legacy';

const W = Dimensions.get('window').width;
const C = { bg: '#12161b', card: '#1c222a', ink: '#eef1f4', mute: '#97a3b1', keep: '#38c48c', del: '#ff6b61' };

export default function App() {
  const [screen, setScreen] = useState('albums');
  const [albums, setAlbums] = useState([]);
  const [msg, setMsg] = useState('Loading albums…');
  const [assets, setAssets] = useState([]);
  const [i, setI] = useState(0);
  const [queue, setQueue] = useState([]);
  const [hist, setHist] = useState([]);
  const [busy, setBusy] = useState(false);
  const pan = useRef(new Animated.Value(0)).current;
  const act = useRef({});

  useEffect(() => {
    (async () => {
      try {
        const p = await ML.requestPermissionsAsync(false, ['photo']);
        if (!p.granted) { setMsg('Photo access is needed. Allow it in Android settings, then reopen the app.'); return; }
        const list = await ML.getAlbumsAsync();
        list.sort((a, b) => a.title.localeCompare(b.title));
        setAlbums([{ id: 'all', title: 'All photos' }, ...list]);
        setMsg('');
      } catch (e) { setMsg('Error: ' + e.message); }
    })();
  }, []);

  async function open(album) {
    setBusy(true);
    try {
      let all = [], after;
      for (;;) {
        const r = await ML.getAssetsAsync({ album: album.id === 'all' ? undefined : album.id, mediaType: 'photo', first: 500, after });
        all = all.concat(r.assets);
        if (!r.hasNextPage) break;
        after = r.endCursor;
      }
      setAssets(all); setI(0); setQueue([]); setHist([]); pan.setValue(0); setScreen('swipe');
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
    Animated.timing(pan, { toValue: dir * W * 1.2, duration: 180, useNativeDriver: false }).start(() => {
      act.current.decide(dir);
      pan.setValue(0);
    });
  }
  act.current = { decide, fling };

  const resp = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderMove: (_, g) => pan.setValue(g.dx),
    onPanResponderRelease: (_, g) => {
      if (g.dx > 110) act.current.fling(1);
      else if (g.dx < -110) act.current.fling(-1);
      else Animated.spring(pan, { toValue: 0, useNativeDriver: false }).start();
    },
  })).current;

  async function purge() {
    if (!queue.length) return;
    try {
      const ok = await ML.deleteAssetsAsync(queue.map(a => a.id));
      if (ok) { setQueue([]); setHist([]); Alert.alert('Deleted', 'The photos were removed.'); }
    } catch (e) { Alert.alert('Not deleted', e.message); }
  }

  if (screen === 'albums') {
    return (
      <View style={s.root}>
        <StatusBar barStyle="light-content" />
        <Text style={s.h1}>Choose an album</Text>
        {msg ? <Text style={s.mute}>{msg}</Text> : null}
        {busy ? <ActivityIndicator color={C.ink} style={{ margin: 16 }} /> : null}
        <FlatList data={albums} keyExtractor={a => String(a.id)} renderItem={({ item }) => (
          <Pressable style={s.row} onPress={() => open(item)}>
            <Text style={s.rowT}>{item.title}</Text>
            {item.assetCount != null ? <Text style={s.mute}>{item.assetCount}</Text> : null}
          </Pressable>
        )} />
      </View>
    );
  }

  const done = i >= assets.length;
  const rot = pan.interpolate({ inputRange: [-W, 0, W], outputRange: ['-15deg', '0deg', '15deg'] });
  const kOp = pan.interpolate({ inputRange: [0, 110], outputRange: [0, 1], extrapolate: 'clamp' });
  const dOp = pan.interpolate({ inputRange: [-110, 0], outputRange: [1, 0], extrapolate: 'clamp' });

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" />
      <View style={s.top}>
        <Pressable onPress={() => setScreen('albums')}><Text style={s.link}>‹ Albums</Text></Pressable>
        <Text style={s.mute}>{Math.min(i + 1, assets.length)} / {assets.length}</Text>
        <Pressable onPress={purge} disabled={!queue.length}>
          <Text style={[s.link, { color: queue.length ? C.del : C.mute }]}>Delete {queue.length}</Text>
        </Pressable>
      </View>
      {done ? (
        <View style={s.center}>
          <Text style={s.h1}>Album finished</Text>
          <Text style={s.mute}>{queue.length} photos are waiting to be deleted.</Text>
          <Pressable style={[s.btn, { backgroundColor: C.del }]} onPress={purge}><Text style={s.btnT}>Delete {queue.length} photos</Text></Pressable>
          <Pressable style={s.btn} onPress={undo}><Text style={s.btnT}>Undo last</Text></Pressable>
        </View>
      ) : (
        <>
          <View style={s.center}>
            <Animated.View {...resp.panHandlers} style={[s.card, { transform: [{ translateX: pan }, { rotate: rot }] }]}>
              <Image source={{ uri: assets[i].uri }} style={s.img} resizeMode="contain" />
              <Animated.Text style={[s.stamp, { left: 16, color: C.keep, opacity: kOp }]}>KEEP</Animated.Text>
              <Animated.Text style={[s.stamp, { right: 16, color: C.del, opacity: dOp }]}>DELETE</Animated.Text>
            </Animated.View>
          </View>
          <Text style={s.name} numberOfLines={1}>{assets[i].filename}</Text>
          <View style={s.acts}>
            <Pressable style={[s.round, { borderColor: C.del }]} onPress={() => fling(-1)}><Text style={[s.rt, { color: C.del }]}>✕</Text></Pressable>
            <Pressable style={[s.round, s.small]} onPress={undo}><Text style={[s.rt, { color: C.ink, fontSize: 20 }]}>↺</Text></Pressable>
            <Pressable style={[s.round, { borderColor: C.keep }]} onPress={() => fling(1)}><Text style={[s.rt, { color: C.keep }]}>✓</Text></Pressable>
          </View>
          <Text style={[s.mute, { textAlign: 'center', marginBottom: 12 }]}>Swipe left to queue for deletion. Tap Delete to remove them.</Text>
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
  card: { width: W - 32, height: '92%', backgroundColor: C.card, borderRadius: 18, overflow: 'hidden' },
  img: { width: '100%', height: '100%' },
  stamp: { position: 'absolute', top: 20, fontSize: 28, fontWeight: '800', borderWidth: 4, borderRadius: 10, paddingHorizontal: 10 },
  name: { color: C.mute, textAlign: 'center', fontSize: 13, marginTop: 6 },
  acts: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 20, paddingVertical: 12 },
  round: { width: 64, height: 64, borderRadius: 32, borderWidth: 2, borderColor: C.mute, alignItems: 'center', justifyContent: 'center' },
  small: { width: 48, height: 48, borderRadius: 24 },
  rt: { fontSize: 26, fontWeight: '700' },
  btn: { backgroundColor: C.card, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 24, marginTop: 14 },
  btnT: { color: C.ink, fontSize: 16, fontWeight: '600' },
});
