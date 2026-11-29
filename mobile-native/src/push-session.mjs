// Serialize native FCM work, invalidate pending registration synchronously on logout,
// and remember an unfinished cleanup across process restarts. Never log tokens/phones.
export function createPushSession(deps) {
  let epoch = 0;
  let queue = Promise.resolve();
  let binding = deps.load();
  const save = (value) => { binding = value; deps.save(value); };
  const enqueue = (work) => {
    const next = queue.catch(() => {}).then(work);
    queue = next;
    return next;
  };
  async function clearBinding() {
    if (!binding) return;
    // A failure is retained and prevents handing this token to a different account.
    await deps.deleteToken();
    if (binding.token) await deps.remove(binding.phone, binding.token);
    save(null);
  }
  return {
    register(phone, { prompt = true } = {}) {
      const ticket = epoch;
      const active = () => ticket === epoch && phone && deps.currentPhone() === phone;
      return enqueue(async () => {
        if (!active()) return 'stale';
        if (binding && (binding.retired || binding.phone !== phone)) await clearBinding();
        let permission = await deps.permission();
        if (permission !== 'granted' && permission !== 'denied' && prompt) permission = await deps.requestPermission();
        if (!active()) return 'stale';
        if (permission !== 'granted') return permission;
        const token = await deps.getToken();
        if (!token) throw new Error('empty-token');
        if (!active()) { await deps.deleteToken(); return 'stale'; }
        if (binding?.token && binding.token !== token) await deps.remove(binding.phone, binding.token);
        // Persist before the network write: logout/restart can clean up a late write.
        save({ phone, token, retired: false });
        await deps.add(phone, token);
        if (!active()) { save({ ...binding, retired: true }); await clearBinding(); return 'stale'; }
        return 'registered';
      });
    },
    logout() {
      epoch++;
      if (binding) save({ ...binding, retired: true });
      return enqueue(async () => { await clearBinding(); await deps.clearDelivered(); });
    },
    reconcile() {
      return enqueue(async () => {
        if (binding && (binding.retired || binding.phone !== deps.currentPhone())) await clearBinding();
      });
    }
  };
}
