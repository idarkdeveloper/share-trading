import 'package:shared_preferences/shared_preferences.dart';

typedef Connection = ({Uri api, Uri actions, String name});

/// The paired server's two addresses and the device name. None of it is secret; the device secret is kept apart.
class ConnectionStore {
  static const _a = 'conn:api', _s = 'conn:actions', _n = 'conn:name';

  Future<void> save(Connection c) async {
    final p = await SharedPreferences.getInstance();
    await p.setString(_a, c.api.toString());
    await p.setString(_s, c.actions.toString());
    await p.setString(_n, c.name);
  }

  Future<Connection?> load() async {
    final p = await SharedPreferences.getInstance();
    final a = Uri.tryParse(p.getString(_a) ?? ''),
        s = Uri.tryParse(p.getString(_s) ?? ''),
        n = p.getString(_n);
    if (a == null ||
        s == null ||
        n == null ||
        !a.hasAuthority ||
        !s.hasAuthority) {
      return null;
    }
    return (api: a, actions: s, name: n);
  }

  Future<void> clear() async {
    final p = await SharedPreferences.getInstance();
    for (final k in [_a, _s, _n]) {
      await p.remove(k);
    }
  }
}
