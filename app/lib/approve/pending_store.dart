import 'package:shared_preferences/shared_preferences.dart';

final _idRe = RegExp(r'^[0-9a-f]{12}$');

/// Remembers that an approval was SENT for an offer, so a restart never sends it again. It survives the app being killed.
abstract class PendingStore {
  Future<void> markSent(String offerId, String requestId);
  Future<String?> sentRequestFor(String offerId);
  Future<void> clear(String offerId);
}

class PrefsPendingStore implements PendingStore {
  String _k(String id) => 'pending:$id';

  @override
  Future<void> markSent(String offerId, String requestId) async {
    if (!_idRe.hasMatch(offerId)) return;
    await (await SharedPreferences.getInstance()).setString(
      _k(offerId),
      requestId.isEmpty ? 'sent' : requestId,
    );
  }

  @override
  Future<String?> sentRequestFor(String offerId) async {
    if (!_idRe.hasMatch(offerId)) return null;
    return (await SharedPreferences.getInstance()).getString(_k(offerId));
  }

  @override
  Future<void> clear(String offerId) async {
    if (!_idRe.hasMatch(offerId)) return;
    await (await SharedPreferences.getInstance()).remove(_k(offerId));
  }
}

class MemoryPendingStore implements PendingStore {
  final Map<String, String> data = {};
  @override
  Future<void> markSent(String offerId, String requestId) async =>
      data[offerId] = requestId.isEmpty ? 'sent' : requestId;
  @override
  Future<String?> sentRequestFor(String offerId) async => data[offerId];
  @override
  Future<void> clear(String offerId) async => data.remove(offerId);
}
