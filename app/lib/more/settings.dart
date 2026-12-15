import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

const ideasFilters = ['All', 'Claude', 'Deals', 'Insiders', 'Funds'];
const lockChoices = [1, 5, 15];

/// The few choices the app remembers. A choice is saved only when it is made.
class AppSettings extends ChangeNotifier {
  bool reduceEffects = false;
  int lockMinutes = 5;
  String ideasFilter = 'All';

  static const _kEffects = 'set:reduceEffects',
      _kLock = 'set:lockMinutes',
      _kFilter = 'set:ideasFilter';

  Future<void> load() async {
    final p = await SharedPreferences.getInstance();
    reduceEffects = p.getBool(_kEffects) ?? false;
    final lock = p.getInt(_kLock);
    lockMinutes = lockChoices.contains(lock) ? lock! : 5;
    final f = p.getString(_kFilter);
    ideasFilter = ideasFilters.contains(f) ? f! : 'All';
    notifyListeners();
  }

  Future<void> setReduceEffects(bool v) async {
    reduceEffects = v;
    notifyListeners();
    await (await SharedPreferences.getInstance()).setBool(_kEffects, v);
  }

  Future<void> setLockMinutes(int m) async {
    if (!lockChoices.contains(m)) return;
    lockMinutes = m;
    notifyListeners();
    await (await SharedPreferences.getInstance()).setInt(_kLock, m);
  }

  Future<void> setIdeasFilter(String f) async {
    if (!ideasFilters.contains(f)) return;
    ideasFilter = f;
    notifyListeners();
    await (await SharedPreferences.getInstance()).setString(_kFilter, f);
  }
}
