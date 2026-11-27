/* ==========================================================================
   محرك الربط السحابي والمزامنة الفورية وإدارة مكتبة الأجندات وإشارات المسجل
   ========================================================================== */

(function () {
  const SUPABASE_URL = 'https://qvmfaaudskpxiacaxbpn.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_gI8IwaPlHai5Vjjv1o1urw_mGJ0KpkI';
  let sharedSupa = null;

  function getSupa() {
    if (!sharedSupa && window.supabase && window.supabase.createClient) {
      sharedSupa = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        realtime: { params: { eventsPerSecond: 25 } }
      });
    }
    return sharedSupa;
  }

  window.studioDirectoryApi = {
    listMeetings: async function () {
      const supa = getSupa();
      if (!supa) return [];
      try {
        const { data, error } = await supa.rpc('list_studio_meetings');
        if (!error && Array.isArray(data)) return data;
      } catch (_) {}
      return [];
    },
    saveMeetingByCode: async function (targetCode, deckDoc) {
      const supa = getSupa();
      const cleanCode = (targetCode || '').trim();
      if (!cleanCode) return false;
      try {
        localStorage.setItem('studio_deck_doc_' + cleanCode, JSON.stringify({ deck: deckDoc, _sender: 'init' }));
      } catch (_) {}
      if (!supa) return true;
      try {
        const { error } = await supa.rpc('save_studio_meeting', {
          p_code: cleanCode,
          p_title: deckDoc.title || 'اجتماع جديد',
          p_deck_data: deckDoc
        });
        return !error;
      } catch (_) {
        return false;
      }
    },
    deleteMeetingByCode: async function (targetCode) {
      const supa = getSupa();
      const cleanCode = (targetCode || '').trim();
      if (!cleanCode) return false;
      try {
        localStorage.removeItem('studio_deck_doc_' + cleanCode);
        localStorage.removeItem('studio_live_state_' + cleanCode);
      } catch (_) {}
      if (!supa) return true;
      try {
        const { error } = await supa.rpc('delete_studio_meeting', { p_code: cleanCode });
        return !error;
      } catch (_) {
        return false;
      }
    }
  };

  window.createStudioCloud = function createStudioCloud(deckCode, callbacks) {
    const code = (deckCode || 'spine-01').trim();
    const channelName = 'studio-sync-' + encodeURIComponent(code);
    const localDeckKey = 'studio_deck_doc_' + code;
    const localStateKey = 'studio_live_state_' + code;
    const senderId = 'peer-' + Math.random().toString(36).slice(2, 10);

    const supa = getSupa();
    let channel = null;
    let localBus = null;
    let isOnline = false;
    let saveTimer = null;
    let lastStateTs = 0;
    let lastRecStatusTs = 0;
    let lastRecCmdId = '';
    let lastDeckSig = '';
    let pollTimer = null;
    let onVisibilityOrShow = null;

    let cachedLiveNav = { flatIndex: 0, revealedCount: 0 };
    let cachedRecStatus = null;
    let cachedRecCmd = null;

    function handleIncomingLiveState(st) {
      if (!st) return;

      // معالجة تحديثات حالة المسجل عن بُعد (بين الحاسوب والآيفون)
      if (st.recStatus && st.recStatus.updatedAt && st.recStatus.sender !== senderId) {
        if (st.recStatus.updatedAt > lastRecStatusTs) {
          lastRecStatusTs = st.recStatus.updatedAt;
          cachedRecStatus = st.recStatus;
          if (callbacks.onRecSignal) {
            callbacks.onRecSignal({ kind: 'status', data: st.recStatus });
          }
        }
      }

      if (st.recCmd && st.recCmd.cmdId && st.recCmd.sender !== senderId) {
        if (st.recCmd.cmdId !== lastRecCmdId) {
          lastRecCmdId = st.recCmd.cmdId;
          cachedRecCmd = st.recCmd;
          if (callbacks.onRecSignal) {
            callbacks.onRecSignal({ kind: 'cmd', data: st.recCmd });
          }
        }
      }

      if (typeof st.flatIndex === 'number') {
        cachedLiveNav = { flatIndex: st.flatIndex, revealedCount: st.revealedCount || 0 };
        if (st.sender === senderId) return;
        const ts = Number(st.updatedAt || 0);
        if (ts && ts <= lastStateTs) return;
        if (ts) lastStateTs = ts;
        if (callbacks.onLiveState) callbacks.onLiveState(st);
      }
    }

    function handleDirectRecPacket(pkt) {
      if (!pkt || pkt.sender === senderId) return;
      if (pkt.kind === 'status' && pkt.data) {
        if (pkt.data.updatedAt > lastRecStatusTs) {
          lastRecStatusTs = pkt.data.updatedAt;
          cachedRecStatus = pkt.data;
          if (callbacks.onRecSignal) callbacks.onRecSignal(pkt);
        }
      } else if (pkt.kind === 'cmd' && pkt.data && pkt.data.cmdId !== lastRecCmdId) {
        lastRecCmdId = pkt.data.cmdId;
        cachedRecCmd = pkt.data;
        if (callbacks.onRecSignal) callbacks.onRecSignal(pkt);
      }
    }

    if ('BroadcastChannel' in window) {
      localBus = new BroadcastChannel(channelName);
      localBus.onmessage = function (ev) {
        const msg = ev.data;
        if (!msg || msg.sender === senderId) return;
        if (msg.type === 'LIVE_STATE') {
          handleIncomingLiveState(msg.state);
        } else if (msg.type === 'REC_SIGNAL') {
          handleDirectRecPacket(msg.packet);
        } else if (msg.type === 'DECK_UPDATED' && callbacks.onRemoteDeck) {
          callbacks.onRemoteDeck(msg.deck);
        }
      };
    }

    function onStorage(ev) {
      if (ev.key === localStateKey && ev.newValue) {
        try {
          handleIncomingLiveState(JSON.parse(ev.newValue));
        } catch (_) {}
      } else if (ev.key === localDeckKey && ev.newValue && callbacks.onRemoteDeck) {
        try {
          const parsed = JSON.parse(ev.newValue);
          if (parsed && parsed._sender !== senderId) callbacks.onRemoteDeck(parsed.deck);
        } catch (_) {}
      }
    }
    window.addEventListener('storage', onStorage);

    if (supa) {
      try {
        channel = supa.channel(channelName, {
          config: { broadcast: { self: false, ack: false } }
        });

        channel
          .on('broadcast', { event: 'live_nav' }, function (payload) {
            if (payload && payload.payload) handleIncomingLiveState(payload.payload);
          })
          .on('broadcast', { event: 'rec_signal' }, function (payload) {
            if (payload && payload.payload) handleDirectRecPacket(payload.payload);
          })
          .on('broadcast', { event: 'deck_saved' }, function (payload) {
            if (payload && payload.payload && payload.payload.sender !== senderId) {
              if (callbacks.onRemoteDeck && payload.payload.deck) {
                callbacks.onRemoteDeck(payload.payload.deck);
              }
            }
          })
          .subscribe(function (status) {
            isOnline = (status === 'SUBSCRIBED');
            if (callbacks.onConnection) callbacks.onConnection(isOnline);
          });

        async function syncNowFromCloud() {
          if (document.hidden || !supa) return;
          try {
            const { data, error } = await supa.rpc('get_studio_meeting', { p_code: code });
            if (error || !data) return;
            if (data.live_state) handleIncomingLiveState(data.live_state);
            if (data.deck_data) {
              const sig = JSON.stringify(data.deck_data);
              if (sig !== lastDeckSig) {
                lastDeckSig = sig;
                try {
                  localStorage.setItem(localDeckKey, JSON.stringify({ deck: data.deck_data, _sender: senderId }));
                } catch (_) {}
                if (callbacks.onRemoteDeck) callbacks.onRemoteDeck(data.deck_data);
              }
            }
          } catch (_) {}
        }

        onVisibilityOrShow = function () {
          if (!document.hidden) syncNowFromCloud();
        };
        window.addEventListener('pageshow', onVisibilityOrShow);
        document.addEventListener('visibilitychange', onVisibilityOrShow);

        pollTimer = setInterval(syncNowFromCloud, 650);
      } catch (_) {
        isOnline = false;
        if (callbacks.onConnection) callbacks.onConnection(false);
      }
    }

    async function loadMeeting() {
      if (supa) {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const { data, error } = await supa.rpc('get_studio_meeting', { p_code: code });
            if (!error && data && data.deck_data) {
              lastDeckSig = JSON.stringify(data.deck_data);
              if (data.live_state) {
                cachedLiveNav = {
                  flatIndex: data.live_state.flatIndex || 0,
                  revealedCount: data.live_state.revealedCount || 0
                };
                if (data.live_state.recStatus) cachedRecStatus = data.live_state.recStatus;
              }
              try {
                localStorage.setItem(localDeckKey, JSON.stringify({ deck: data.deck_data, _sender: senderId }));
              } catch (_) {}
              return {
                deck: data.deck_data,
                liveState: data.live_state || { flatIndex: 0, revealedCount: 0 }
              };
            }
            if (!error) break;
          } catch (_) {}
          if (attempt === 0) {
            await new Promise(function (r) { setTimeout(r, 450); });
          }
        }
      }

      try {
        const cached = localStorage.getItem(localDeckKey);
        if (cached) {
          const parsed = JSON.parse(cached);
          const stRaw = localStorage.getItem(localStateKey);
          const st = stRaw ? JSON.parse(stRaw) : { flatIndex: 0, revealedCount: 0 };
          if (parsed && parsed.deck) {
            lastDeckSig = JSON.stringify(parsed.deck);
            return { deck: parsed.deck, liveState: st };
          }
        }
      } catch (_) {}

      const fresh = window.createDefaultMeetingDeck();
      await saveDeckImmediate(fresh);
      return { deck: fresh, liveState: { flatIndex: 0, revealedCount: 0 } };
    }

    async function saveDeckImmediate(deckDoc) {
      lastDeckSig = JSON.stringify(deckDoc);
      try {
        localStorage.setItem(localDeckKey, JSON.stringify({ deck: deckDoc, _sender: senderId }));
      } catch (_) {}

      if (localBus) {
        localBus.postMessage({ type: 'DECK_UPDATED', sender: senderId, deck: deckDoc });
      }

      if (supa) {
        try {
          if (callbacks.onSaveStatus) callbacks.onSaveStatus('saving');
          await supa.rpc('save_studio_meeting', {
            p_code: code,
            p_title: deckDoc.title || 'اجتماع استراتيجي',
            p_deck_data: deckDoc
          });
          if (channel && isOnline) {
            channel.send({
              type: 'broadcast',
              event: 'deck_saved',
              payload: { sender: senderId, deck: deckDoc }
            });
          }
          if (callbacks.onSaveStatus) callbacks.onSaveStatus('saved');
        } catch (_) {
          if (callbacks.onSaveStatus) callbacks.onSaveStatus('local');
        }
      }
    }

    function scheduleSaveDeck(deckDoc) {
      if (callbacks.onSaveStatus) callbacks.onSaveStatus('saving');
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(function () {
        saveDeckImmediate(deckDoc);
      }, 420);
    }

    function persistCombinedLiveState(stateObj) {
      try {
        localStorage.setItem(localStateKey, JSON.stringify(stateObj));
      } catch (_) {}
      if (supa) {
        supa.rpc('sync_studio_meeting_state', {
          p_code: code,
          p_live_state: stateObj
        }).then(function () {}).catch(function () {});
      }
    }

    function pushLiveState(flatIndex, revealedCount) {
      const nowTs = Date.now();
      lastStateTs = nowTs;
      cachedLiveNav = { flatIndex: flatIndex, revealedCount: revealedCount };
      const stateObj = {
        flatIndex: flatIndex,
        revealedCount: revealedCount,
        sender: senderId,
        updatedAt: nowTs,
        recStatus: cachedRecStatus,
        recCmd: cachedRecCmd
      };

      if (localBus) {
        localBus.postMessage({ type: 'LIVE_STATE', sender: senderId, state: stateObj });
      }
      if (channel && isOnline) {
        channel.send({ type: 'broadcast', event: 'live_nav', payload: stateObj });
      }
      persistCombinedLiveState(stateObj);
    }

    function pushRecorderStatus(statusPayload) {
      const nowTs = Date.now();
      const data = Object.assign({}, statusPayload, { sender: senderId, updatedAt: nowTs });
      cachedRecStatus = data;
      const pkt = { sender: senderId, kind: 'status', data: data };

      if (localBus) {
        localBus.postMessage({ type: 'REC_SIGNAL', sender: senderId, packet: pkt });
      }
      if (channel && isOnline) {
        channel.send({ type: 'broadcast', event: 'rec_signal', payload: pkt });
      }
      persistCombinedLiveState({
        flatIndex: cachedLiveNav.flatIndex,
        revealedCount: cachedLiveNav.revealedCount,
        sender: senderId,
        updatedAt: lastStateTs || nowTs,
        recStatus: cachedRecStatus,
        recCmd: cachedRecCmd
      });
    }

    function pushRecorderCommand(actionName, extraObj) {
      const nowTs = Date.now();
      const cmdId = 'cmd-' + nowTs + '-' + Math.random().toString(36).slice(2, 6);
      lastRecCmdId = cmdId;
      const data = Object.assign({ cmdId: cmdId, action: actionName, sender: senderId, sentAt: nowTs }, extraObj || {});
      cachedRecCmd = data;
      const pkt = { sender: senderId, kind: 'cmd', data: data };

      if (localBus) {
        localBus.postMessage({ type: 'REC_SIGNAL', sender: senderId, packet: pkt });
      }
      if (channel && isOnline) {
        channel.send({ type: 'broadcast', event: 'rec_signal', payload: pkt });
      }
      persistCombinedLiveState({
        flatIndex: cachedLiveNav.flatIndex,
        revealedCount: cachedLiveNav.revealedCount,
        sender: senderId,
        updatedAt: lastStateTs || nowTs,
        recStatus: cachedRecStatus,
        recCmd: cachedRecCmd
      });
    }

    function destroy() {
      if (pollTimer) clearInterval(pollTimer);
      if (saveTimer) clearTimeout(saveTimer);
      window.removeEventListener('storage', onStorage);
      if (onVisibilityOrShow) {
        window.removeEventListener('pageshow', onVisibilityOrShow);
        document.removeEventListener('visibilitychange', onVisibilityOrShow);
      }
      if (localBus) {
        try { localBus.close(); } catch (_) {}
      }
      if (channel && supa) {
        try { supa.removeChannel(channel); } catch (_) {}
      }
    }

    return {
      code: code,
      senderId: senderId,
      loadMeeting: loadMeeting,
      scheduleSaveDeck: scheduleSaveDeck,
      saveDeckImmediate: saveDeckImmediate,
      pushLiveState: pushLiveState,
      pushRecorderStatus: pushRecorderStatus,
      pushRecorderCommand: pushRecorderCommand,
      destroy: destroy
    };
  };
})();
