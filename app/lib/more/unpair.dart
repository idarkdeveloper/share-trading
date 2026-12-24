import '../data/connection_store.dart';
import '../data/services.dart';

/// Forget this phone: the secret, the key, every saved answer and the server's address.
Future<void> unpairThisPhone(AppServices sv, ConnectionStore connection) async {
  sv.clearJobs();
  await sv.secrets.clear();
  try {
    await sv.key.delete();
  } on Object {
    // a key that cannot be deleted must not stop the rest being forgotten
  }
  await sv.cache.clearAll();
  await connection.clear();
}
