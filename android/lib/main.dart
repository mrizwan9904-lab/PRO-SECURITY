import 'dart:convert';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'pro_notes.dart';
import 'developer_pic.dart';
const ch = MethodChannel('pro_security/native');
const gold = Color(0xFFB8860B);

// App logo (launcher icon) lock screen ke liye embedded — asset bundle
// manual build mein bhi hamesha maujood rahe.
const _logoB64 =
  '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'
  'AAAASUVORK5CYII=';
void main() => runApp(const App());
class App extends StatelessWidget {
  const App({super.key});
  @override Widget build(BuildContext c) => MaterialApp(title: 'PRO SECURITY', debugShowCheckedModeBanner: false,
    theme: ThemeData(useMaterial3: true, colorSchemeSeed: gold, scaffoldBackgroundColor: const Color(0xFFFBF8F0),
      cardTheme: CardThemeData(elevation: 0, color: Colors.white, shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16), side: const BorderSide(color: Color(0xFFE8DFC8)))),
      inputDecorationTheme: InputDecorationTheme(filled: true, fillColor: Colors.white,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: Color(0xFFE8DFC8))),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: Color(0xFFE8DFC8)))),
      appBarTheme: const AppBarTheme(backgroundColor: Color(0xFFFBF8F0), elevation: 0, centerTitle: false)),
    home: const Home());
}
class Home extends StatefulWidget { const Home({super.key}); @override State<Home> createState() => _S(); }
class _S extends State<Home> with WidgetsBindingObserver {
  bool? hasVault; Map<String,dynamic>? vault; int tab = 0;
  bool bioAvailable=false, bioEnabled=false, pinEnabled=false, autoLockEnabled=true;
  bool _bioAutoTried=false, _suppressAutoLock=false;
  String query = '', noteQuery = '', noteFolder = 'All';
  String genPass = '';
  // v3.3.6 generator: Random (length slider) / Passphrase (words slider)
  String genMode = 'random';
  double genLength = 20, genWords = 5;
  bool genUpper = true, genLower = true, genNumbers = true, genSymbols = true;
  bool genCapitalize = true, genAddNumber = true;
  String genSeparator = '-';
  bool driveConnected=false, drivePending=false, driveBusy=false;
  bool autofillEnabled=false; String autofillDiag='';
  String driveEmail=''; int driveLastSyncAt=0;
  final secret = TextEditingController();
  final confirmSecret = TextEditingController();
  bool showSecret=false, showConfirm=false;
  @override void initState() { super.initState(); WidgetsBinding.instance.addObserver(this); genPass = generate();
    _initApp();
  }
  @override void dispose() { WidgetsBinding.instance.removeObserver(this); secret.dispose(); confirmSecret.dispose(); super.dispose(); }
  @override void didChangeAppLifecycleState(AppLifecycleState state) {
    if (!autoLockEnabled || _suppressAutoLock) return;
    if (state == AppLifecycleState.paused || state == AppLifecycleState.hidden) {
      if (vault != null) {
        ch.invokeMethod('lock').catchError((_) => null);
        // Note viewer/editor/detail routes bhi band karo, warna
        // lock ke baad bhi secret screen par reh jayegi.
        if (mounted) {
          Navigator.of(context).popUntil((r) => r.isFirst);
          setState(() { vault = null; _bioAutoTried = false; });
        }
      }
    } else if (state == AppLifecycleState.resumed) {
      if (vault == null && hasVault == true && bioAvailable && bioEnabled && !_bioAutoTried) {
        _bioAutoTried = true;
        WidgetsBinding.instance.addPostFrameCallback((_) => unlockBio());
      }
    }
  }
  Future<void> _initApp() async {
    try {
      final v = await ch.invokeMethod<bool>('hasVault');
      if (!mounted) return;
      setState(() => hasVault = v ?? false);
      await refreshBio(); await refreshDrive(); await refreshAutofill();
      // Fingerprint auto-call: app khulte hi prompt, button dabana nahi.
      if (v == true && bioAvailable && bioEnabled && !_bioAutoTried && mounted) {
        _bioAutoTried = true;
        WidgetsBinding.instance.addPostFrameCallback((_) => unlockBio());
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => hasVault = false);
      toast('Vault check failed — try restarting app');
    }
  }
  Future<void> copySensitive(String text, String msg) async {
    try {
      await ch.invokeMethod('copySensitive', {'text': text});
    } catch (_) {
      await Clipboard.setData(ClipboardData(text: text));
    }
    if (mounted) toast('$msg (45s baad auto-clear)');
  }
  Future<void> refreshBio() async {
    try { final m = await ch.invokeMethod<Map>('biometricStatus');
      if (mounted && m != null) setState(() { bioAvailable = m['available'] == true;
        bioEnabled = m['enabled'] == true; pinEnabled = m['pinEnabled'] == true;
        if (m.containsKey('autoLockEnabled')) autoLockEnabled = m['autoLockEnabled'] == true; });
    } catch (_) {}
  }
  Future<void> refreshAutofill() async {
    try { final m = await ch.invokeMethod<Map>('autofillStatus');
      if (mounted && m != null) setState(() { autofillEnabled = m['enabled'] == true;
        autofillDiag = (m['diag'] ?? '').toString(); });
    } catch (_) {}
  }
  String autofillDiagLine() {
    if (autofillDiag.isEmpty) return 'Last autofill check: abhi koi request nahi aayi';
    try { final d = jsonDecode(autofillDiag) as Map<String,dynamic>;
      final at = (d['at'] as num?)?.toInt() ?? 0;
      if (at == 0) return 'Last autofill check: abhi koi request nahi aayi';
      final when = DateTime.fromMillisecondsSinceEpoch(at);
      final hh = when.hour.toString().padLeft(2,'0'), mm = when.minute.toString().padLeft(2,'0');
      return 'Last autofill check $hh:$mm · ${d['pkg']} · user ${d['usernameFields']} / pass ${d['passwordFields']} / code ${d['otpFields']} · strip ${d['inlineRequested'] == true ? 'yes' : 'no'} · ${d['result']}';
    } catch (_) { return 'Last autofill check: $autofillDiag'; }
  }
  Future<void> refreshDrive() async {
    try { final m = await ch.invokeMethod<Map>('driveStatus');
      if (mounted && m != null) setState(() { driveConnected = m['connected'] == true;
        driveEmail = (m['email'] ?? '').toString();
        driveLastSyncAt = (m['lastSyncAt'] as num?)?.toInt() ?? 0;
        drivePending = m['pending'] == true; });
    } catch (_) {}
  }
  Future<void> continueWithGoogle() async {
    if (driveBusy) return;
    _suppressAutoLock = true;
    setState(() => driveBusy = true);
    try {
      final msg = await ch.invokeMethod<String>('continueWithGoogle');
      await refreshDrive();
      // Restore may have created local vault; merge may have changed it.
      try { final v = await ch.invokeMethod<bool>('hasVault');
        if (mounted) setState(() => hasVault = v ?? hasVault); } catch (_) {}
      if (vault != null) {
        try { final v = await ch.invokeMethod<String>('reloadVault');
          if (mounted && v != null) setState(() => vault = repairVault(jsonDecode(v) as Map<String,dynamic>)); } catch (_) {}
      }
      toast(msg ?? 'Google connected');
    } on PlatformException catch (e) { toast(e.message ?? 'Google sign-in failed'); }
    finally { _suppressAutoLock = false; if (mounted) setState(() => driveBusy = false); }
  }
  Future<void> importBackupFile() async {
    // Flow: Continue with Google -> Import backup file (file select)
    // -> master password prompt -> verify -> vault restored -> Sync now.
    _suppressAutoLock = true;
    String? state;
    try {
      state = await ch.invokeMethod<String>('importBackupFile', {'masterPassword': '', 'backupPassword': ''});
    } on PlatformException catch (e) { toast(e.message ?? 'Import failed'); _suppressAutoLock = false; return; }
    final master = TextEditingController(); final backupPw = TextEditingController();
    final ok = await showDialog<bool>(context: context, builder: (_) => AlertDialog(
      title: const Text('Master password'),
      content: Column(mainAxisSize: MainAxisSize.min, children: [
        const Text('File mil gayi. Apna master password likho — sahi hua to vault add/restore ho jayega, ghalat hua to kuch import nahi hoga.'),
        const SizedBox(height: 12),
        TextField(controller: master, obscureText: true, autofocus: true,
          decoration: const InputDecoration(labelText: 'Master password')),
        if (state == 'protected') ...[
          const SizedBox(height: 12),
          TextField(controller: backupPw, obscureText: true,
            decoration: const InputDecoration(labelText: 'File password (agar master se alag hai)')),
        ],
      ]),
      actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Restore vault'))]));
    if (ok != true) { _suppressAutoLock = false; return; }
    if (master.text.isEmpty) { toast('Master password likho'); _suppressAutoLock = false; return; }
    try {
      final msg = await ch.invokeMethod<String>('importBackupConfirm',
        {'masterPassword': master.text, 'backupPassword': backupPw.text});
      final v = await ch.invokeMethod<bool>('hasVault');
      if (mounted) setState(() { hasVault = v ?? true; vault = null; });
      await refreshBio(); await refreshDrive();
      toast(msg ?? 'Vault restore ho gaya — master password se unlock karo');
    } on PlatformException catch (e) { toast(e.message ?? 'Import failed'); }
    finally { _suppressAutoLock = false; master.clear(); backupPw.clear(); }
  }
  Future<void> unlockBio() async {
    _suppressAutoLock = true;
    try { final v = await ch.invokeMethod<String>('unlockBiometric');
      if (mounted) setState(() => vault = repairVault(jsonDecode(v!) as Map<String,dynamic>));
      secret.clear();
      if (driveConnected && !driveBusy) continueWithGoogle();
    } on PlatformException catch (e) { toast(e.message ?? 'Fingerprint nahi laga — PIN / master password use karo'); }
    finally { _suppressAutoLock = false; }
  }
  Future<bool> verifyBefore(String action) async {
    // Password/TOTP show/copy se pehle har dafa fingerprint verify.
    if (bioAvailable) {
      _suppressAutoLock = true;
      try { await ch.invokeMethod('verifyBiometric', {'action': action}); return true; }
      on PlatformException catch (e) { toast(e.message ?? 'Fingerprint verify nahi hua'); }
      finally { _suppressAutoLock = false; }
    }
    // Fallback: PIN, woh bhi na ho to master password.
    final c = TextEditingController();
    final ok = await showDialog<bool>(context: context, builder: (_) => AlertDialog(
      title: Text('Verify to $action'),
      content: TextField(controller: c, obscureText: true, autofocus: true,
        decoration: const InputDecoration(labelText: 'PIN / master password', prefixIcon: Icon(Icons.lock)),
        onSubmitted: (_) => Navigator.pop(context, true)),
      actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Verify'))]));
    if (ok != true) return false;
    try { await ch.invokeMethod('verifySecret', {'secret': c.text}); return true; }
    on PlatformException catch (e) { toast(e.message ?? 'Wrong PIN / password'); return false; }
  }
  Future<void> offerEnableBio() async {
    await refreshBio();
    if (!bioAvailable || bioEnabled || vault == null || !mounted) return;
    final ok = await showDialog<bool>(context: context, builder: (_) => AlertDialog(
      title: const Text('Fingerprint unlock on karein?'),
      content: const Text('Agli dafa app khulte hi fingerprint lagega, master password har waqt nahi likhna padega. PIN / master password fallback rahega.'),
      actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Later')),
        FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Turn on'))]));
    if (ok == true) {
      try { await ch.invokeMethod('enableBiometric'); await refreshBio(); toast('Fingerprint unlock on ho gaya'); }
      on PlatformException catch (e) { toast(e.message ?? 'Fingerprint on nahi hua'); }
    }
  }

  // v3.3.12: purani save bug repair — title mein URL/domain aur
  // Website URL khali ho to URL wali field mein move karo, title
  // saaf naam (Filen) banao. Sirf khali URL par, user ka data
  // overwrite nahi hota.
  Map<String,dynamic> repairVault(Map<String,dynamic> v) {
    final list = v['logins'];
    if (list is List) {
      for (final e in list) {
        if (e is Map) {
          final title = (e['title'] ?? '').toString().trim();
          final url = (e['url'] ?? '').toString().trim();
          final host = _hostOf(title);
          if (url.isEmpty && host.isNotEmpty) {
            e['url'] = 'https://$host';
            e['title'] = _prettyTitle(host);
          }
        }
      }
    }
    return v;
  }
  String _hostOf(String s) {
    var u = s.trim().toLowerCase();
    if (u.isEmpty || u.contains(' ')) return '';
    u = u.replaceFirst(RegExp(r'^https?://'), '').replaceFirst(RegExp(r'^www\.'), '');
    u = u.split('/').first.split(':').first;
    return RegExp(r'^[a-z0-9-]+(\.[a-z0-9-]+)+$').hasMatch(u) ? u : '';
  }
  String _prettyTitle(String host) {
    final parts = host.split('.');
    var label = parts.length >= 2 ? parts[parts.length - 2] : parts.first;
    if (label.length <= 2 && parts.length >= 3) label = parts[parts.length - 3];
    return label.isEmpty ? host : label[0].toUpperCase() + label.substring(1);
  }
  List<dynamic> get logins => (vault?['logins'] as List?) ?? [];
  List<dynamic> get notes => (vault?['notes'] as List?) ?? [];
  List<dynamic> get trash => (vault?['trash'] as List?) ?? [];
  Future<void> save() async {
    await ch.invokeMethod('saveVault', {'vault': jsonEncode(vault)});
    if (mounted) setState(() => drivePending = true);
    if (driveConnected && !driveBusy) {
      // Sync only when changed; silent, badge shows result.
      try { await ch.invokeMethod<String>('continueWithGoogle'); } catch (_) {}
      await refreshDrive();
      if (vault != null) {
        try { final v = await ch.invokeMethod<String>('reloadVault');
          if (mounted && v != null) setState(() => vault = repairVault(jsonDecode(v) as Map<String,dynamic>)); } catch (_) {}
      }
    }
  }
  void toast(String m) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m), behavior: SnackBarBehavior.floating));
  Future<void> unlock() async {
    if (hasVault != true) {
      if (secret.text.isEmpty) { toast('Master password likho'); return; }
      if (secret.text != confirmSecret.text) { toast('Master password aur Confirm master password match nahi karte — dono ek jaise likho'); return; }
    }
    try {
      final s = hasVault == true
        ? await ch.invokeMethod<String>('unlock', {'secret': secret.text})
        : await ch.invokeMethod<String>('createVault', {'password': secret.text});
      setState(() => vault = repairVault(jsonDecode(s!) as Map<String,dynamic>)); secret.clear(); confirmSecret.clear(); offerEnableBio();
      if (driveConnected && !driveBusy) continueWithGoogle();
    } on PlatformException catch (e) { toast(e.message ?? 'Wrong password / PIN'); }
  }
  static const _words = [
    'amber','anchor','apple','arrow','atlas','autumn','bamboo','beacon','birch','breeze',
    'bridge','bright','bronze','bubble','cabin','cactus','candle','canyon','cedar','cherry',
    'cinder','clover','cobalt','comet','copper','coral','cosmos','cotton','crystal','cypress',
    'daisy','dawn','delta','desert','diamond','dolphin','dragon','drift','dune','eagle',
    'ember','emerald','falcon','feather','fern','flame','flint','forest','frost','garden',
    'garnet','glacier','golden','granite','harbor','hazel','heron','honey','horizon','indigo',
    'iris','ivory','jade','jasmine','juniper','karma','lagoon','lantern','laurel','lava',
    'lemon','lilac','linden','lotus','lunar','magnet','mango','maple','marble','meadow',
    'mercury','meteor','mint','mirror','misty','monsoon','mosaic','moss','nectar','night',
    'noble','oasis','ocean','olive','onyx','opal','orchid','otter','palm','pearl',
    'pepper','pine','planet','plaza','plume','polar','poppy','prairie','quartz','quest',
    'quiet','rain','raven','reef','ridge','river','robin','rocket','rose','ruby',
    'saffron','sage','sahara','salmon','sapphire','sequoia','shadow','sierra','silver','sky',
    'solar','sparrow','spice','spring','stone','storm','summit','sunset','tango','teak',
    'thunder','tiger','topaz','tulip','tundra','turtle','umbra','valley','velvet','violet',
    'walnut','willow','winter','wisteria','wolf','xenon','yellow','zephyr','zinc','zircon'];
  String generate() {
    final r = Random.secure();
    if (genMode == 'passphrase') {
      final words = List.generate(genWords.round(), (_) {
        final w = _words[r.nextInt(_words.length)];
        return genCapitalize ? w[0].toUpperCase() + w.substring(1) : w;
      });
      var out = words.join(genSeparator);
      if (genAddNumber) out += '${genSeparator}${10 + r.nextInt(90)}';
      return out;
    }
    var chars = '';
    if (genLower) chars += 'abcdefghjkmnpqrstuvwxyz';
    if (genUpper) chars += 'ABCDEFGHJKMNPQRSTUVWXYZ';
    if (genNumbers) chars += '23456789';
    if (genSymbols) chars += '!@#\$%^&*';
    if (chars.isEmpty) chars = 'abcdefghjkmnpqrstuvwxyz';
    return List.generate(genLength.round(),
        (_) => chars[r.nextInt(chars.length)]).join();
  }
  void regen() => setState(() => genPass = generate());
  // v3.3.7 TOTP QR: otpauth://totp/Issuer:account?secret=XYZ se secret
  // nikaal kar TOTP field mein; title/username khali hon to bhar do.
  bool applyQr(String text, TextEditingController totp,
      TextEditingController title, TextEditingController user) {
    final t = text.trim();
    if (t.toLowerCase().startsWith('otpauth://')) {
      final uri = Uri.tryParse(t);
      final secret = uri?.queryParameters['secret'] ?? '';
      if (secret.isEmpty) { toast('QR code mein 2FA secret nahi mila'); return false; }
      totp.text = secret;
      final label = Uri.decodeComponent(uri!.pathSegments.isEmpty ? '' : uri.pathSegments.last);
      final issuer = uri.queryParameters['issuer'] ?? '';
      if (title.text.trim().isEmpty && issuer.isNotEmpty) title.text = issuer;
      if (user.text.trim().isEmpty && label.contains(':')) {
        user.text = label.split(':').last.trim();
        if (title.text.trim().isEmpty) title.text = label.split(':').first.trim();
      }
      toast('2FA secret filled from QR code');
      return true;
    }
    if (RegExp(r'^[A-Za-z2-7 =\-]+$').hasMatch(t) && t.replaceAll(RegExp(r'[ =\-]'), '').length >= 16) {
      totp.text = t.replaceAll(RegExp(r'[ =\-]'), '').toUpperCase();
      toast('2FA secret filled from QR code');
      return true;
    }
    toast('Ye 2FA QR code nahi hai');
    return false;
  }
  Future<void> editLogin([Map<String,dynamic>? item]) async {
    final title = TextEditingController(text: item?['title'] ?? '');
    final url = TextEditingController(text: item?['url'] ?? '');
    final user = TextEditingController(text: item?['username'] ?? '');
    final pass = TextEditingController(text: item?['password'] ?? '');
    final totp = TextEditingController(text: item?['totp'] ?? '');
    final confirm = TextEditingController(text: item?['password'] ?? '');
    final tags = TextEditingController(text: ((item?['tags'] as List?) ?? []).join(', '));
    final notes = TextEditingController(text: item?['notes'] ?? '');
    bool favorite = item?['favorite'] == true;
    bool show = false;
    final ok = await showModalBottomSheet<bool>(context: context, isScrollControlled: true,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (_) => StatefulBuilder(builder: (_, setSt) => Padding(
        padding: EdgeInsets.only(left: 20, right: 20, top: 20, bottom: MediaQuery.of(context).viewInsets.bottom + 20),
        child: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(item == null ? 'Add login' : 'Edit login', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
          const SizedBox(height: 16),
          TextField(controller: title, decoration: const InputDecoration(labelText: 'Title', prefixIcon: Icon(Icons.label))),
          const SizedBox(height: 12),
          TextField(controller: url, keyboardType: TextInputType.url, decoration: const InputDecoration(labelText: 'Website URL', prefixIcon: Icon(Icons.link))),
          const SizedBox(height: 12),
          TextField(controller: user, decoration: const InputDecoration(labelText: 'Username / email', prefixIcon: Icon(Icons.person))),
          const SizedBox(height: 12),
          TextField(controller: pass, obscureText: !show, decoration: InputDecoration(labelText: 'Password', prefixIcon: const Icon(Icons.lock),
            suffixIcon: Row(mainAxisSize: MainAxisSize.min, children: [
              IconButton(icon: Icon(show ? Icons.visibility_off : Icons.visibility), onPressed: () async { if (!show && item != null && !await verifyBefore('show password')) return; setSt(() => show = !show); }),
              IconButton(icon: const Icon(Icons.refresh), tooltip: 'Generate', onPressed: () => pass.text = generate())]))),
          const SizedBox(height: 12),
          const SizedBox(height: 12),
          TextField(controller: confirm, obscureText: !show, decoration: const InputDecoration(labelText: 'Confirm Password', prefixIcon: Icon(Icons.lock_outline))),
          const SizedBox(height: 12),
          TextField(controller: totp, decoration: const InputDecoration(labelText: '2FA Secret Key (TOTP)', prefixIcon: Icon(Icons.timer))),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(child: OutlinedButton.icon(
              icon: const Icon(Icons.qr_code_scanner),
              label: const Text('Scan QR code'),
              onPressed: () async {
                try {
                  final text = await ch.invokeMethod<String>('scanQr');
                  if (text != null && applyQr(text, totp, title, user)) setSt(() {});
                } on PlatformException catch (e) { toast(e.message ?? 'QR scan failed'); }
              })),
            const SizedBox(width: 8),
            Expanded(child: OutlinedButton.icon(
              icon: const Icon(Icons.photo_library),
              label: const Text('Upload QR'),
              onPressed: () async {
                try {
                  final text = await ch.invokeMethod<String>('uploadQr');
                  if (text == null) { toast('No QR code found in that photo'); return; }
                  if (applyQr(text, totp, title, user)) setSt(() {});
                } on PlatformException catch (e) { toast(e.message ?? 'QR upload failed'); }
              })),
          ]),
          const SizedBox(height: 12),
          TextField(controller: tags, decoration: const InputDecoration(labelText: 'Tags', hintText: 'e.g. work, personal, urgent', prefixIcon: Icon(Icons.sell))),
          const SizedBox(height: 12),
          TextField(controller: notes, maxLines: 3, decoration: const InputDecoration(labelText: 'Notes', hintText: 'Any extra details...', prefixIcon: Icon(Icons.note))),
          CheckboxListTile(contentPadding: EdgeInsets.zero, controlAffinity: ListTileControlAffinity.leading,
            title: const Text('Mark as favorite'), value: favorite,
            onChanged: (v) => setSt(() => favorite = v ?? false)),
          const SizedBox(height: 20),
          FilledButton(onPressed: () {
            if (confirm.text != pass.text) { toast('Passwords match nahi karte'); return; }
            Navigator.pop(context, true);
          }, child: const Text('Save')),
        ])))));
    if (ok != true) return;
    final data = {...?item, 'id': item?['id'] ?? DateTime.now().millisecondsSinceEpoch.toString(),
      'title': title.text.trim(), 'url': url.text.trim(), 'username': user.text.trim(), 'password': pass.text,
      'totp': totp.text.trim(),
      'tags': tags.text.split(',').map((e) => e.trim()).where((e) => e.isNotEmpty).toList(),
      'notes': notes.text, 'favorite': favorite,
      'updatedAt': DateTime.now().millisecondsSinceEpoch};
    setState(() => vault!['logins'] = [...logins.where((e) => e['id'] != data['id']), data]);
    await save(); toast('Saved');
  }
  Future<void> viewLogin(Map<String,dynamic> e) async {
    String? code; bool show = false; bool showCode = false;
    if ((e['totp'] ?? '').toString().isNotEmpty) {
      try { code = await ch.invokeMethod<String>('totp', {'secret': e['totp']}); } catch (_) {}
    }
    if (!mounted) return;
    showModalBottomSheet(context: context, shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (_) => StatefulBuilder(builder: (_, setSt) => Padding(padding: const EdgeInsets.all(20),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [CircleAvatar(backgroundColor: gold.withOpacity(.15), child: Text((e['title'] ?? '?').toString().characters.first.toUpperCase(), style: const TextStyle(color: gold, fontWeight: FontWeight.bold))),
            const SizedBox(width: 12), Expanded(child: Text(e['title'] ?? '', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold))),
            IconButton(icon: const Icon(Icons.edit), onPressed: () { Navigator.pop(context); editLogin(e); })]),
          const SizedBox(height: 16),
          _row(Icons.person, 'Username', e['username'] ?? ''),
          ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.lock, color: gold), title: const Text('Password', style: TextStyle(fontSize: 12, color: Colors.grey)),
            subtitle: SelectableText(show ? (e['password'] ?? '') : '••••••••••••', style: const TextStyle(fontSize: 16, color: Colors.black)),
            trailing: Row(mainAxisSize: MainAxisSize.min, children: [
              IconButton(icon: Icon(show ? Icons.visibility_off : Icons.visibility), onPressed: () async { if (!show && !await verifyBefore('show password')) return; setSt(() => show = !show); }),
              IconButton(icon: const Icon(Icons.copy), onPressed: () async { if (!await verifyBefore('copy password')) return; await copySensitive((e['password'] ?? '').toString(), 'Password copied'); })])),
          if (code != null) ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.timer, color: gold),
            title: const Text('2FA code', style: TextStyle(fontSize: 12, color: Colors.grey)),
            subtitle: SelectableText(showCode ? code! : '••••••', style: const TextStyle(fontSize: 16, color: Colors.black)),
            trailing: Row(mainAxisSize: MainAxisSize.min, children: [
              IconButton(icon: Icon(showCode ? Icons.visibility_off : Icons.visibility), onPressed: () async { if (!showCode && !await verifyBefore('show 2FA code')) return; setSt(() => showCode = !showCode); }),
              IconButton(icon: const Icon(Icons.copy), onPressed: () async { if (!await verifyBefore('copy 2FA code')) return; await copySensitive(code!, '2FA code copied'); })])),
          _row(Icons.link, 'Website', e['url'] ?? ''),
          if (((e['tags'] as List?) ?? []).isNotEmpty) _row(Icons.sell, 'Tags', ((e['tags'] as List).join(', '))),
          if ((e['notes'] ?? '').toString().isNotEmpty) _row(Icons.note, 'Notes', e['notes'] ?? ''),
        ]))));
  }
  Widget _row(IconData i, String label, String v) => ListTile(contentPadding: EdgeInsets.zero,
    leading: Icon(i, color: gold), title: Text(label, style: const TextStyle(fontSize: 12, color: Colors.grey)),
    subtitle: SelectableText(v.isEmpty ? '—' : v, style: const TextStyle(fontSize: 16, color: Colors.black)),
    trailing: v.isEmpty ? null : IconButton(icon: const Icon(Icons.copy, size: 20),
      onPressed: () async { await copySensitive(v, 'Copied'); }));
  Widget vaultTab() {
    final items = logins.where((e) => '${e['title']} ${e['username']} ${e['url']}'
        .toLowerCase().contains(query.toLowerCase())).toList()
      ..sort((a, b) => ((b['favorite'] == true ? 1 : 0) - (a['favorite'] == true ? 1 : 0))
          .compareTo(0) != 0 ? ((b['favorite'] == true ? 1 : 0) - (a['favorite'] == true ? 1 : 0))
          : '${a['title']}'.toLowerCase().compareTo('${b['title']}'.toLowerCase()));
    return Column(children: [
      Padding(padding: const EdgeInsets.fromLTRB(16, 8, 16, 8), child: TextField(
        decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Search vault'),
        onChanged: (v) => setState(() => query = v))),
      Expanded(child: items.isEmpty ? _empty(Icons.lock_outline, 'No credentials', 'Tap + to add your first login')
        : ListView.builder(padding: const EdgeInsets.symmetric(horizontal: 16), itemCount: items.length, itemBuilder: (_, i) {
            final e = Map<String,dynamic>.from(items[i]);
            return Card(margin: const EdgeInsets.only(bottom: 10), child: ListTile(
              leading: CircleAvatar(backgroundColor: gold.withOpacity(.15),
                child: Text((e['title'] ?? '?').toString().isEmpty ? '?' : (e['title']).toString().characters.first.toUpperCase(),
                  style: const TextStyle(color: gold, fontWeight: FontWeight.bold))),
              title: Text(e['title']?.toString() ?? '', style: const TextStyle(fontWeight: FontWeight.w600)),
              subtitle: Text(e['username']?.toString() ?? '', maxLines: 1, overflow: TextOverflow.ellipsis),
              trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                IconButton(icon: const Icon(Icons.copy, size: 20), tooltip: 'Copy password',
                  onPressed: () async { if (!await verifyBefore('copy password')) return; await copySensitive((e['password'] ?? '').toString(), 'Password copied'); }),
                PopupMenuButton<String>(onSelected: (v) async {
                  if (v == 'edit') editLogin(e);
                  else if (v == 'delete') {
                    final ok = await _confirm('Move to trash?', '${e['title']} trash mein chala jayega.');
                    if (ok) {
                      final trashed = {...e, 'kind': 'login', 'deletedAt': DateTime.now().millisecondsSinceEpoch};
                      setState(() {
                        vault!['logins'] = logins.where((x) => x['id'] != e['id']).toList();
                        vault!['trash'] = [...trash, trashed];
                      });
                      await save(); toast('Moved to trash');
                    }
                  }
                }, itemBuilder: (_) => const [
                  PopupMenuItem(value: 'edit', child: Text('Edit')),
                  PopupMenuItem(value: 'delete', child: Text('Delete'))]),
              ]),
              onTap: () => viewLogin(e)));
          })),
    ]);
  }
  Future<bool> _confirm(String t, String m) async => await showDialog<bool>(context: context,
    builder: (_) => AlertDialog(title: Text(t), content: Text(m), actions: [
      TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
      FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Delete'))])) ?? false;
  Widget _empty(IconData i, String t, String s) => Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
    Icon(i, size: 56, color: gold.withOpacity(.5)), const SizedBox(height: 12),
    Text(t, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
    Text(s, style: const TextStyle(color: Colors.grey))]));
  // ---- Notes: CRUD + search + pin + folders, secrets masked ----
  List<String> get folders {
    final f = <String>{};
    for (final n in notes) { final v = (n['folder'] ?? '').toString().trim(); if (v.isNotEmpty) f.add(v); }
    return f.toList()..sort();
  }
  Future<void> editNote([Map<String,dynamic>? item]) async {
    // Locked note edit karne se pehle bhi verify — editor content dikhata hai.
    if (item != null && item['locked'] != false && !await verifyBefore('edit note')) return;
    if (!mounted) return;
    final data = await Navigator.push<Map<String,dynamic>>(
      context,
      MaterialPageRoute(builder: (_) => ProNoteEditorScreen(item: item, existingFolders: folders)),
    );
    if (data == null || !mounted) return;
    setState(() => vault!['notes'] = [...notes.where((e) => e['id'] != data['id']), data]);
    await save(); toast('Note saved');
  }
  void viewNote(Map<String,dynamic> e) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ProNoteViewerScreen(
          note: e,
          verifyBefore: verifyBefore,
          onCopySensitive: copySensitive,
          onUpdate: (updated) async {
            setState(() => vault!['notes'] = notes.map((n) => n['id'] == updated['id'] ? updated : n).toList());
            await save();
          },
          onEdit: () => editNote(e),
          onDelete: () async {
            final ok = await _confirm('Move to trash?', '${e['title']} trash mein chala jayega.');
            if (ok) {
              final trashed = {...e, 'kind': 'note', 'deletedAt': DateTime.now().millisecondsSinceEpoch};
              setState(() {
                vault!['notes'] = notes.where((x) => x['id'] != e['id']).toList();
                vault!['trash'] = [...trash, trashed];
              });
              await save(); toast('Moved to trash');
            }
          },
        ),
      ),
    );
  }
  Future<void> togglePin(Map<String,dynamic> e) async {
    setState(() => vault!['notes'] = notes.map((n) => n['id'] == e['id'] ? {...Map<String,dynamic>.from(n), 'pinned': !(n['pinned'] == true)} : n).toList());
    await save();
  }
  Widget notesTab() {
    var items = notes.map((e) => Map<String,dynamic>.from(e)).where((e) {
      final q = noteQuery.toLowerCase();
      final tagsStr = (e['tags'] is List) ? (e['tags'] as List).join(' ') : '';
      final matchQ = q.isEmpty || '${e['title']} ${e['folder']} $tagsStr'.toLowerCase().contains(q);
      final matchF = noteFolder == 'All' || (noteFolder == 'Pinned' ? e['pinned'] == true : (e['folder'] ?? '') == noteFolder);
      return matchQ && matchF;
    }).toList()
      ..sort((a, b) {
        final p = (b['pinned'] == true ? 1 : 0) - (a['pinned'] == true ? 1 : 0);
        return p != 0 ? p : '${a['title']}'.toLowerCase().compareTo('${b['title']}'.toLowerCase());
      });
    final chips = ['All', 'Pinned', ...folders];
    return Column(children: [
      Padding(padding: const EdgeInsets.fromLTRB(16, 8, 16, 4), child: TextField(
        decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Search notes'),
        onChanged: (v) => setState(() => noteQuery = v))),
      SizedBox(height: 44, child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 16),
        children: chips.map((f) => Padding(padding: const EdgeInsets.only(right: 8),
          child: ChoiceChip(label: Text(f), selected: noteFolder == f,
            onSelected: (_) => setState(() => noteFolder = f)))).toList())),
      Expanded(child: items.isEmpty ? _empty(Icons.note_outlined, 'No notes', 'Tap + to add a secure note')
        : ListView.builder(padding: const EdgeInsets.symmetric(horizontal: 16), itemCount: items.length, itemBuilder: (_, i) {
            final e = items[i];
            return Card(margin: const EdgeInsets.only(bottom: 10), child: ListTile(
              leading: CircleAvatar(backgroundColor: gold.withOpacity(.15), child: const Icon(Icons.note, color: gold)),
              title: Row(children: [Flexible(child: Text(e['title']?.toString() ?? 'Note', style: const TextStyle(fontWeight: FontWeight.w600), overflow: TextOverflow.ellipsis)),
                if (e['pinned'] == true) const Padding(padding: EdgeInsets.only(left: 6), child: Icon(Icons.push_pin, size: 16, color: gold))]),
              subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(noteFirstLine((e['content'] ?? e['body'] ?? '').toString()),
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13)),
                if ((e['folder'] ?? '').toString().isNotEmpty)
                  Text(e['folder'].toString(),
                    style: const TextStyle(fontSize: 11, color: Colors.grey)),
              ]),
              trailing: PopupMenuButton<String>(onSelected: (v) async {
                if (v == 'pin') togglePin(e);
                else if (v == 'copy') {
                  if (await verifyBefore('copy note')) {
                    await copySensitive(
                      cleanNoteHtml((e['content'] ?? e['body'] ?? '').toString()),
                      'Note copied');
                  }
                }
                else if (v == 'edit') editNote(e);
                else if (v == 'delete') {
                  final ok = await _confirm('Move to trash?', '${e['title']} trash mein chala jayega.');
                  if (ok) {
                    final trashed = {...e, 'kind': 'note', 'deletedAt': DateTime.now().millisecondsSinceEpoch};
                    setState(() {
                      vault!['notes'] = notes.where((x) => x['id'] != e['id']).toList();
                      vault!['trash'] = [...trash, trashed];
                    });
                    await save(); toast('Moved to trash');
                  }
                }
              }, itemBuilder: (_) => [
                const PopupMenuItem(value: 'copy', child: Text('Copy note')),
                PopupMenuItem(value: 'pin', child: Text(e['pinned'] == true ? 'Unpin' : 'Pin')),
                const PopupMenuItem(value: 'edit', child: Text('Edit')),
                const PopupMenuItem(value: 'delete', child: Text('Delete'))]),
              onLongPress: () async {
                if (await verifyBefore('copy note')) {
                  await copySensitive(
                    cleanNoteHtml((e['content'] ?? e['body'] ?? '').toString()),
                    'Note copied');
                }
              },
              onTap: () => viewNote(e)));
          })),
    ]);
  }
  Widget generatorTab() => SingleChildScrollView(
    padding: const EdgeInsets.all(16), child: Card(child: Padding(
    padding: const EdgeInsets.all(20), child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const Row(children: [Icon(Icons.key, color: gold), SizedBox(width: 8),
        Text('Password generator', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold))]),
      const SizedBox(height: 16),
      SegmentedButton<String>(
        segments: const [
          ButtonSegment(value: 'random', icon: Icon(Icons.shuffle), label: Text('Random')),
          ButtonSegment(value: 'passphrase', icon: Icon(Icons.text_fields), label: Text('Passphrase')),
        ],
        selected: {genMode},
        onSelectionChanged: (v) { genMode = v.first; regen(); }),
      const SizedBox(height: 16),
      Container(padding: const EdgeInsets.all(14), decoration: BoxDecoration(color: const Color(0xFFFBF8F0),
        borderRadius: BorderRadius.circular(14), border: Border.all(color: const Color(0xFFE8DFC8))),
        child: SelectableText(genPass, style: const TextStyle(fontSize: 17, fontFamily: 'monospace'))),
      const SizedBox(height: 8),
      Text(genMode == 'random'
          ? '${genPass.length} characters · ${genLength.round() >= 16 ? 'Strong' : genLength.round() >= 12 ? 'Good' : 'Weak — length barhao'}'
          : '${genWords.round()} words · ${genWords.round() >= 5 ? 'Strong' : 'Good'}',
        style: const TextStyle(color: Colors.grey, fontSize: 12)),
      const SizedBox(height: 8),
      if (genMode == 'random') ...[
        Row(children: [
          const Text('Length', style: TextStyle(fontWeight: FontWeight.w600)),
          const Spacer(),
          Text('${genLength.round()} characters',
            style: const TextStyle(fontWeight: FontWeight.bold, color: gold)),
        ]),
        Slider(value: genLength, min: 8, max: 64, divisions: 56,
          label: '${genLength.round()}',
          onChanged: (v) { genLength = v; regen(); }),
        Wrap(spacing: 8, children: [
          FilterChip(label: const Text('ABC'), selected: genUpper,
            onSelected: (v) { genUpper = v; regen(); }),
          FilterChip(label: const Text('abc'), selected: genLower,
            onSelected: (v) { genLower = v; regen(); }),
          FilterChip(label: const Text('123'), selected: genNumbers,
            onSelected: (v) { genNumbers = v; regen(); }),
          FilterChip(label: const Text('#@!'), selected: genSymbols,
            onSelected: (v) { genSymbols = v; regen(); }),
        ]),
      ] else ...[
        Row(children: [
          const Text('Words', style: TextStyle(fontWeight: FontWeight.w600)),
          const Spacer(),
          Text('${genWords.round()} words',
            style: const TextStyle(fontWeight: FontWeight.bold, color: gold)),
        ]),
        Slider(value: genWords, min: 3, max: 10, divisions: 7,
          label: '${genWords.round()}',
          onChanged: (v) { genWords = v; regen(); }),
        Wrap(spacing: 8, children: [
          for (final sep in ['-', '_', '.', ' '])
            ChoiceChip(label: Text(sep == ' ' ? 'space' : sep),
              selected: genSeparator == sep,
              onSelected: (_) { genSeparator = sep; regen(); }),
          FilterChip(label: const Text('Capitalize'), selected: genCapitalize,
            onSelected: (v) { genCapitalize = v; regen(); }),
          FilterChip(label: const Text('Add number'), selected: genAddNumber,
            onSelected: (v) { genAddNumber = v; regen(); }),
        ]),
      ],
      const SizedBox(height: 16),
      Row(children: [
        Expanded(child: FilledButton.icon(icon: const Icon(Icons.refresh), label: const Text('Generate new'),
          onPressed: regen)),
        const SizedBox(width: 12),
        Expanded(child: OutlinedButton.icon(icon: const Icon(Icons.copy), label: const Text('Copy'),
          onPressed: () async { await copySensitive(genPass, 'Generated password copied'); })),
      ]),
    ]))));

  Widget trashTab() {
    if (trash.isEmpty) return _empty(Icons.delete_outline, 'Trash is empty', 'Deleted items yahan aayenge');
    return Column(children: [
      Padding(padding: const EdgeInsets.fromLTRB(16, 8, 16, 4), child: Row(children: [
        Expanded(child: Text('${trash.length} item(s)', style: const TextStyle(color: Colors.grey))),
        TextButton.icon(icon: const Icon(Icons.delete_forever), label: const Text('Empty trash'),
          onPressed: () async { final ok = await _confirm('Empty trash?', 'Sab items hamesha ke liye delete ho jayenge.');
            if (ok) { setState(() => vault!['trash'] = []); await save(); toast('Trash emptied'); } }),
      ])),
      Expanded(child: ListView.builder(padding: const EdgeInsets.symmetric(horizontal: 16), itemCount: trash.length, itemBuilder: (_, i) {
        final e = Map<String,dynamic>.from(trash[i]);
        return Card(margin: const EdgeInsets.only(bottom: 10), child: ListTile(
          leading: const CircleAvatar(backgroundColor: Color(0xFFF3E8E8), child: Icon(Icons.delete_outline, color: Colors.red)),
          title: Text(e['title']?.toString() ?? 'Item', style: const TextStyle(fontWeight: FontWeight.w600)),
          subtitle: const Text('••••••••••••'),
          trailing: Row(mainAxisSize: MainAxisSize.min, children: [
            IconButton(icon: const Icon(Icons.restore), tooltip: 'Restore', onPressed: () async {
              setState(() { vault!['trash'] = trash.where((x) => x['id'] != e['id']).toList();
                final restored = Map<String,dynamic>.from(e)..remove('kind')..remove('deletedAt');
                if (e['kind'] == 'login' || (e['kind'] == null && e.containsKey('password'))) { vault!['logins'] = [...logins, restored]; }
                else { vault!['notes'] = [...notes, restored]; } });
              await save(); toast('Restored'); }),
            IconButton(icon: const Icon(Icons.delete_forever, color: Colors.red), tooltip: 'Delete forever', onPressed: () async {
              final ok = await _confirm('Delete forever?', '${e['title']} hamesha ke liye delete ho jayega.');
              if (ok) { setState(() => vault!['trash'] = trash.where((x) => x['id'] != e['id']).toList()); await save(); } }),
          ])));
      })),
    ]);
  }
  Widget settingsTab() {
    final weak = logins.where((e) => (e['password'] ?? '').toString().length < 12).length;
    final reused = logins.length - logins.map((e) => e['password']).toSet().length;
    final no2fa = logins.where((e) => (e['totp'] ?? '').toString().isEmpty).length;
    return ListView(padding: const EdgeInsets.all(16), children: [
      Card(child: ListTile(leading: const Icon(Icons.health_and_safety, color: gold),
        title: const Text('Vault health (Watchtower)', style: TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text('${logins.length} logins · $weak weak · $reused reused · $no2fa without 2FA'))),
      Card(child: ListTile(leading: const Icon(Icons.lock_clock, color: gold),
        title: const Text('Auto-lock on background', style: TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text(autoLockEnabled ? 'On — app band/switch karne par vault lock hoga' : 'Off — sirf Lock now par lock hoga'),
        trailing: Switch(value: autoLockEnabled, onChanged: (v) async {
          try { await ch.invokeMethod('setAutoLock', {'enabled': v});
            if (mounted) setState(() => autoLockEnabled = v);
            toast(v ? 'Auto-lock on' : 'Auto-lock off');
          } catch (_) {} }))),
      Card(child: ListTile(leading: const Icon(Icons.fingerprint, color: gold),
        title: const Text('Fingerprint unlock', style: TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text(!bioAvailable ? 'Is phone par fingerprint available nahi'
          : bioEnabled ? 'On — app khulte hi fingerprint lagega' : 'Off — on karne par fingerprint se khulega'),
        trailing: bioAvailable ? Switch(value: bioEnabled, onChanged: (v) async {
          try { await ch.invokeMethod(v ? 'enableBiometric' : 'disableBiometric'); await refreshBio();
            toast(v ? 'Fingerprint unlock on' : 'Fingerprint unlock off'); }
          on PlatformException catch (e) { toast(e.message ?? 'Fingerprint change nahi hua'); } }) : null)),
      Card(child: ListTile(leading: const Icon(Icons.pin, color: gold),
        title: const Text('PIN unlock', style: TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text(pinEnabled ? 'PIN set hai — fingerprint na lage to PIN' : 'PIN set karo — fingerprint ka fallback'),
        trailing: FilledButton(child: Text(pinEnabled ? 'Change PIN' : 'Set PIN'), onPressed: () async {
          final c = TextEditingController();
          final ok = await showDialog<bool>(context: context, builder: (_) => AlertDialog(
            title: const Text('Set PIN'),
            content: TextField(controller: c, obscureText: true, autofocus: true, keyboardType: TextInputType.number,
              maxLength: 8, decoration: const InputDecoration(labelText: 'New PIN (4-8 digits)')),
            actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
              FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Save PIN'))]));
          if (ok != true) return;
          try { await ch.invokeMethod('setPin', {'pin': c.text}); await refreshBio(); toast('PIN set ho gaya'); }
          on PlatformException catch (e) { toast(e.message ?? 'PIN set nahi hua'); }
        }))),
      Card(child: ListTile(leading: const Icon(Icons.auto_fix_high, color: gold),
        title: const Text('Autofill service', style: TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text(autofillEnabled
          ? 'PRO SECURITY default autofill hai ✓\n${autofillDiagLine()}'
          : 'PRO SECURITY default autofill NAHI hai — Turn on karke select karo, warna Gboard par chip nahi aayegi\n${autofillDiagLine()}'),
        isThreeLine: true,
        trailing: FilledButton(onPressed: autofillEnabled ? null : () async { _suppressAutoLock = true; try { await ch.invokeMethod('openAutofillSettings'); } catch (_) {} Future.delayed(const Duration(seconds: 2), () async { _suppressAutoLock = false; await refreshAutofill(); }); }, child: Text(autofillEnabled ? 'Selected ✓' : 'Turn on')))),
      Card(child: ListTile(leading: const Icon(Icons.cloud_sync, color: gold),
        title: const Text('Google Drive sync', style: TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text(driveConnected
          ? 'Connected${driveEmail.isNotEmpty ? ' · $driveEmail' : ''}${drivePending ? ' · Pending sync' : driveLastSyncAt == 0 ? ' · No backup yet' : ' · Synced ✓'}'
          : 'Continue with Google — encrypted backup sync'),
        trailing: Wrap(children: [
          FilledButton(onPressed: driveBusy ? null : continueWithGoogle,
            child: Text(driveBusy ? 'Syncing…' : driveConnected ? 'Sync now' : 'Continue with Google')),
          if (driveConnected) TextButton(onPressed: () async {
            await ch.invokeMethod('driveDisconnect'); await refreshDrive(); toast('Google disconnected');
          }, child: const Text('Disconnect')),
        ]))),
      Card(child: ListTile(leading: const Icon(Icons.backup, color: gold),
        title: const Text('Backup file', style: TextStyle(fontWeight: FontWeight.w600)),
        subtitle: const Text('Extension / Drive backup .json file import karo'),
        trailing: Wrap(children: [
          TextButton(onPressed: () async {
            final meta = await ch.invokeMethod<String>('exportMeta');
            await copySensitive(meta ?? '', 'Encrypted backup copied');
          }, child: const Text('Export')),
          FilledButton(onPressed: importBackupFile, child: const Text('Import file')),
        ]))),
      Card(child: ListTile(leading: const Icon(Icons.shield, color: gold),
        title: const Text('PRO SECURITY v3.3.20 (Flutter)', style: TextStyle(fontWeight: FontWeight.w600)),
        subtitle: const Text('Developed by Muhammad Rizwan\nmrizwan9904@gmail.com\nAll rights reserved'),
        trailing: CircleAvatar(radius: 28,
          backgroundImage: MemoryImage(base64Decode(developerPicB64))))),
    ]);
  }
  @override Widget build(BuildContext context) {
    if (hasVault == null) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (vault == null) return Scaffold(body: Padding(padding: const EdgeInsets.all(24),
      child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Center(child: ClipRRect(borderRadius: BorderRadius.circular(24),
          child: Image.memory(base64Decode(_logoB64), width: 96, height: 96, fit: BoxFit.cover))),
        const SizedBox(height: 12),
        const Text('PRO SECURITY', textAlign: TextAlign.center, style: TextStyle(fontSize: 28, fontWeight: FontWeight.bold)),
        const Text('Your passwords, protected', textAlign: TextAlign.center, style: TextStyle(color: Colors.grey)),
        const SizedBox(height: 32),
        TextField(controller: secret, obscureText: !showSecret,
          decoration: InputDecoration(labelText: hasVault! ? 'Master password / PIN' : 'Master password', prefixIcon: const Icon(Icons.lock),
            suffixIcon: IconButton(icon: Icon(showSecret ? Icons.visibility_off : Icons.visibility),
              tooltip: showSecret ? 'Hide password' : 'Show password',
              onPressed: () => setState(() => showSecret = !showSecret))),
          onSubmitted: (_) => hasVault! ? unlock() : null),
        if (!hasVault!) ...[
          const SizedBox(height: 12),
          TextField(controller: confirmSecret, obscureText: !showConfirm,
            decoration: InputDecoration(labelText: 'Confirm master password', prefixIcon: const Icon(Icons.lock_outline),
              suffixIcon: IconButton(icon: Icon(showConfirm ? Icons.visibility_off : Icons.visibility),
                tooltip: showConfirm ? 'Hide password' : 'Show password',
                onPressed: () => setState(() => showConfirm = !showConfirm))),
            onSubmitted: (_) => unlock()),
        ],
        const SizedBox(height: 16),
        FilledButton(onPressed: unlock, style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
          child: Text(hasVault! ? 'Unlock with PIN / master password' : 'Create vault')),
        // v3.3.4: Continue with Google sirf first time (vault nahi hai),
        // Create master password ke saath. Vault ho to lock screen par nahi;
        // sync Settings se hoga.
        if (!hasVault!) ...[
          const SizedBox(height: 12),
          OutlinedButton.icon(icon: const Icon(Icons.cloud_sync),
            label: Text(driveBusy ? 'Connecting…' : 'Continue with Google'),
            style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
            onPressed: driveBusy ? null : continueWithGoogle),
          const Padding(padding: EdgeInsets.only(top: 8),
            child: Text('Pehle se backup hai? Continue with Google se restore karo.',
              textAlign: TextAlign.center, style: TextStyle(color: Colors.grey, fontSize: 12))),
        ],
        const SizedBox(height: 12),
        OutlinedButton.icon(icon: const Icon(Icons.upload_file), label: const Text('Import backup file'),
          style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
          onPressed: importBackupFile),
        if (hasVault! && bioAvailable && bioEnabled) ...[
          const SizedBox(height: 12),
          OutlinedButton.icon(icon: const Icon(Icons.fingerprint), label: const Text('Use fingerprint'),
            style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)), onPressed: unlockBio),
        ],
        if (hasVault!) const Padding(padding: EdgeInsets.only(top: 12),
          child: Text('Fingerprint na lage to PIN, PIN na ho to master password.', textAlign: TextAlign.center, style: TextStyle(color: Colors.grey, fontSize: 12))),
      ])));
    final pages = [vaultTab(), notesTab(), generatorTab(), trashTab(), settingsTab()];
    final titles = ['Vault', 'Notes', 'Generator', 'Trash', 'Settings'];
    return Scaffold(
      appBar: AppBar(title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('PRO SECURITY', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
          Text(titles[tab], style: const TextStyle(fontSize: 12, color: Colors.grey))]),
        actions: [Chip(label: Text(driveConnected ? (drivePending ? 'Pending sync' : driveLastSyncAt == 0 ? 'No backup yet' : 'Synced ✓') : 'Local vault', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
            backgroundColor: const Color(0xFFF3EBD6), side: BorderSide.none, visualDensity: VisualDensity.compact),
          TextButton.icon(icon: const Icon(Icons.lock, size: 18), label: const Text('Lock now'),
          onPressed: () async { await ch.invokeMethod('lock'); setState(() => vault = null); _bioAutoTried = false; await refreshBio(); if (bioAvailable && bioEnabled) unlockBio(); })]),
      body: pages[tab],
      floatingActionButton: tab == 0
        ? FloatingActionButton.extended(onPressed: () => editLogin(), icon: const Icon(Icons.add), label: const Text('Add login'))
        : tab == 1
          ? FloatingActionButton.extended(onPressed: () => editNote(), icon: const Icon(Icons.add), label: const Text('Add note'))
          : null,
      bottomNavigationBar: NavigationBar(selectedIndex: tab,
        onDestinationSelected: (i) => setState(() => tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.lock_outline), selectedIcon: Icon(Icons.lock), label: 'Vault'),
          NavigationDestination(icon: Icon(Icons.note_outlined), selectedIcon: Icon(Icons.note), label: 'Notes'),
          NavigationDestination(icon: Icon(Icons.key_outlined), selectedIcon: Icon(Icons.key), label: 'Generator'),
          NavigationDestination(icon: Icon(Icons.delete_outline), selectedIcon: Icon(Icons.delete), label: 'Trash'),
          NavigationDestination(icon: Icon(Icons.settings_outlined), selectedIcon: Icon(Icons.settings), label: 'Settings'),
        ]));
  }
}
