import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

const Color _pnGold = Color(0xFFB8860B);
const Color _pnGoldBright = Color(0xFFD4AF37);
const Color _pnCream = Color(0xFFFBF8F0);
const Color _pnBorder = Color(0xFFE8DFC8);


/// Purane (extension rich-editor) notes HTML mein save hain — render se
/// pehle clean formatted text mein badlo, tags kabhi na dikhen.
/// <b>/<strong> -> **bold**, <i>/<em> -> *italic*, <code> -> `code`,
/// headings -> #, <li> -> bullet, <br>/<p>/<div> -> line breaks,
/// entities decode, script/style bilkul hatao.
String cleanNoteHtml(String input) {
  if (!RegExp(r'<\/?(p|div|br|b|strong|i|em|u|span|font|ul|ol|li|h[1-6]|code|pre|blockquote|a|table|tr|td|hr)\b[^>]*>',
      caseSensitive: false).hasMatch(input)) {
    return input;
  }
  var s = input;
  s = s.replaceAll(RegExp(r'<(script|style)[^>]*>.*?</\1>',
      caseSensitive: false, dotAll: true), '');
  s = s.replaceAll(RegExp(r'<!--.*?-->', dotAll: true), '');
  // Links: sirf text rakho
  s = s.replaceAllMapped(
      RegExp(r'<a\b[^>]*>(.*?)</a>', caseSensitive: false, dotAll: true),
      (m) => m.group(1) ?? '');
  // Headings
  for (var i = 1; i <= 6; i++) {
    s = s.replaceAllMapped(
        RegExp('<h$i\\b[^>]*>(.*?)</h$i>', caseSensitive: false, dotAll: true),
        (m) => '\n${'#' * (i > 3 ? 3 : i)} ${m.group(1)?.trim()}\n');
  }
  // Inline formatting -> markdown (renderer clean dikhata hai)
  s = s.replaceAllMapped(
      RegExp(r'<(b|strong)\b[^>]*>(.*?)</\1>', caseSensitive: false, dotAll: true),
      (m) => '**${m.group(2)}**');
  s = s.replaceAllMapped(
      RegExp(r'<(i|em)\b[^>]*>(.*?)</\1>', caseSensitive: false, dotAll: true),
      (m) => '*${m.group(2)}*');
  s = s.replaceAllMapped(
      RegExp(r'<code\b[^>]*>(.*?)</code>', caseSensitive: false, dotAll: true),
      (m) => '`${m.group(1)}`');
  s = s.replaceAllMapped(
      RegExp(r'<blockquote\b[^>]*>(.*?)</blockquote>',
          caseSensitive: false, dotAll: true),
      (m) => '\n> ${m.group(1)?.trim()}\n');
  // Lists
  s = s.replaceAll(RegExp(r'<li\b[^>]*>', caseSensitive: false), '\n- ');
  s = s.replaceAll(RegExp(r'</li\s*>', caseSensitive: false), '');
  s = s.replaceAll(RegExp(r'</?(ul|ol)\b[^>]*>', caseSensitive: false), '\n');
  // Line breaks / blocks
  s = s.replaceAll(RegExp(r'<br\s*/?>', caseSensitive: false), '\n');
  s = s.replaceAll(RegExp(r'<hr\s*/?>', caseSensitive: false), '\n---\n');
  s = s.replaceAll(
      RegExp(r'</(p|div|tr|table)\s*>', caseSensitive: false), '\n');
  s = s.replaceAll(RegExp(r'<(p|div)\b[^>]*>', caseSensitive: false), '\n');
  s = s.replaceAll(RegExp(r'</td\s*>', caseSensitive: false), '  ');
  // Baqi saare tags hatao
  s = s.replaceAll(RegExp(r'<[^>]+>'), '');
  // Entities decode
  s = s
      .replaceAll('&nbsp;', ' ')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'")
      .replaceAll('&apos;', "'")
      .replaceAll('&amp;', '&');
  s = s.replaceAllMapped(RegExp(r'&#(\d+);'), (m) {
    final code = int.tryParse(m.group(1) ?? '');
    return code == null ? '' : String.fromCharCode(code);
  });
  // Zyada khali lines saaf karo
  s = s.replaceAll(RegExp(r'[ \t]+\n'), '\n');
  s = s.replaceAll(RegExp(r'\n{3,}'), '\n\n');
  return s.trim();
}


/// Notes list preview: title ke neeche pehli proper line (dots nahi).
/// HTML/markdown markers saaf karke pehli non-empty line.
String noteFirstLine(String input) {
  final clean = cleanNoteHtml(input);
  for (final raw in clean.split('\n')) {
    var line = raw.trim();
    line = line.replaceAll(RegExp(r'^#{1,6}\s+'), '');
    line = line.replaceAll(RegExp(r'^[-*]\s+(\[[ xX]\]\s+)?'), '');
    line = line.replaceAll(RegExp(r'^>\s?'), '');
    line = line.replaceAll('**', '').replaceAll('`', '');
    line = line.replaceAll(RegExp(r'\*([^*]+)\*'), r'$1');
    line = line.trim();
    if (line.isNotEmpty) return line;
  }
  return 'No content';
}

/// Lightweight zero-dependency Markdown renderer built for PRO SECURITY Notes.
/// - Headings (#, ##, ###) render with gold accents.
/// - Inline **bold**, *italic*, and `code` render cleanly without raw syntax.
/// - Nested bullets (- / *) indent cleanly with dots — NO stacked vertical bars.
/// - Blockquotes (>) render with a single subtle gold vertical bar.
/// - Checklists (- [ ] / - [x]) are tappable in Read Mode.
class ProNoteMarkdown extends StatelessWidget {
  final String content;
  final bool dark;
  final void Function(int lineIndex)? onToggleCheckbox;

  const ProNoteMarkdown({
    super.key,
    required this.content,
    this.dark = false,
    this.onToggleCheckbox,
  });

  Color get _fg => dark ? const Color(0xFFF1EDE2) : const Color(0xFF1F1D18);
  Color get _muted => dark ? const Color(0xFFABA393) : const Color(0xFF6B6559);
  Color get _accent => dark ? _pnGoldBright : _pnGold;
  Color get _codeBg => dark ? const Color(0xFF26231C) : const Color(0xFFF3ECDC);

  List<InlineSpan> _parseInline(String text, TextStyle base) {
    final spans = <InlineSpan>[];
    final pattern = RegExp(r'(\*\*(.+?)\*\*|`([^`]+?)`|\*([^*]+?)\*)');
    int last = 0;
    for (final m in pattern.allMatches(text)) {
      if (m.start > last) {
        spans.add(TextSpan(text: text.substring(last, m.start), style: base));
      }
      if (m.group(2) != null) {
        spans.add(TextSpan(
          text: m.group(2),
          style: base.copyWith(fontWeight: FontWeight.w700, color: _fg),
        ));
      } else if (m.group(3) != null) {
        spans.add(WidgetSpan(
          alignment: PlaceholderAlignment.middle,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
            margin: const EdgeInsets.symmetric(horizontal: 1),
            decoration: BoxDecoration(
              color: _codeBg,
              borderRadius: BorderRadius.circular(5),
            ),
            child: Text(
              m.group(3)!,
              style: base.copyWith(
                fontFamily: 'monospace',
                fontSize: (base.fontSize ?? 15) - 1,
                color: _accent,
              ),
            ),
          ),
        ));
      } else if (m.group(4) != null) {
        spans.add(TextSpan(
          text: m.group(4),
          style: base.copyWith(fontStyle: FontStyle.italic),
        ));
      }
      last = m.end;
    }
    if (last < text.length) {
      spans.add(TextSpan(text: text.substring(last), style: base));
    }
    return spans;
  }

  Widget _richLine(String text, TextStyle style) {
    return Text.rich(
      TextSpan(children: _parseInline(text, style)),
      style: style,
    );
  }

  @override
  Widget build(BuildContext context) {
    final lines = cleanNoteHtml(content).split('\n');
    final widgets = <Widget>[];
    final bodyStyle = TextStyle(fontSize: 15.5, height: 1.48, color: _fg);

    bool inCode = false;
    final codeBuf = <String>[];

    void flushCode() {
      if (codeBuf.isEmpty) return;
      widgets.add(Container(
        width: double.infinity,
        margin: const EdgeInsets.symmetric(vertical: 6),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: _codeBg,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: dark ? const Color(0xFF3A3426) : _pnBorder),
        ),
        child: SelectableText(
          codeBuf.join('\n'),
          style: TextStyle(fontFamily: 'monospace', fontSize: 13.5, color: _fg, height: 1.4),
        ),
      ));
      codeBuf.clear();
    }

    for (int i = 0; i < lines.length; i++) {
      final raw = lines[i];
      final trimmedRight = raw.trimRight();
      final trimmed = trimmedRight.trimLeft();

      if (trimmed.startsWith('```')) {
        if (inCode) {
          flushCode();
          inCode = false;
        } else {
          inCode = true;
        }
        continue;
      }
      if (inCode) {
        codeBuf.add(raw);
        continue;
      }

      if (trimmed.isEmpty) {
        widgets.add(const SizedBox(height: 8));
        continue;
      }

      // Headings
      final hMatch = RegExp(r'^(#{1,3})\s+(.*)$').firstMatch(trimmed);
      if (hMatch != null) {
        final level = hMatch.group(1)!.length;
        final text = hMatch.group(2)!;
        final size = level == 1 ? 21.0 : (level == 2 ? 18.0 : 16.0);
        widgets.add(Padding(
          padding: EdgeInsets.only(top: level == 1 ? 14 : 10, bottom: 4),
          child: _richLine(
            text,
            TextStyle(
              fontSize: size,
              fontWeight: FontWeight.w700,
              color: level <= 2 ? _accent : _fg,
              height: 1.3,
            ),
          ),
        ));
        continue;
      }

      // Blockquote: ALWAYS a single subtle vertical gold bar
      if (trimmed.startsWith('>')) {
        final qText = trimmed.replaceFirst(RegExp(r'^>+\s?'), '');
        widgets.add(Container(
          margin: const EdgeInsets.symmetric(vertical: 3),
          padding: const EdgeInsets.only(left: 12, top: 3, bottom: 3),
          decoration: BoxDecoration(
            border: Border(left: BorderSide(color: _accent, width: 3)),
          ),
          child: _richLine(qText, bodyStyle.copyWith(color: _muted)),
        ));
        continue;
      }

      // Leading spaces -> clean indent level (no stacked quote bars!)
      final leadingSpaces = raw.length - raw.trimLeft().length;
      final indentLevel = (leadingSpaces ~/ 2).clamp(0, 4);
      final indentPad = indentLevel * 16.0;

      // Checklist item: - [ ] or - [x] / * [ ] / * [x]
      final checkMatch = RegExp(r'^[-*]\s+\[([ xX])\]\s+(.*)$').firstMatch(trimmed);
      if (checkMatch != null) {
        final checked = checkMatch.group(1)!.toLowerCase() == 'x';
        final text = checkMatch.group(2)!;
        widgets.add(InkWell(
          borderRadius: BorderRadius.circular(8),
          onTap: onToggleCheckbox == null ? null : () => onToggleCheckbox!(i),
          child: Padding(
            padding: EdgeInsets.only(left: indentPad, top: 3, bottom: 3, right: 4),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 2, right: 8),
                  child: Icon(
                    checked ? Icons.check_box : Icons.check_box_outline_blank,
                    size: 19,
                    color: checked ? _accent : _muted,
                  ),
                ),
                Expanded(
                  child: _richLine(
                    text,
                    bodyStyle.copyWith(
                      decoration: checked ? TextDecoration.lineThrough : null,
                      color: checked ? _muted : _fg,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ));
        continue;
      }

      // Bullet item: - or *
      final bulletMatch = RegExp(r'^[-*]\s+(.*)$').firstMatch(trimmed);
      if (bulletMatch != null) {
        final dot = indentLevel == 0 ? '•' : (indentLevel == 1 ? '◦' : '▪');
        widgets.add(Padding(
          padding: EdgeInsets.only(left: indentPad + 2, top: 2, bottom: 2),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(
                width: 16,
                child: Text(dot, style: bodyStyle.copyWith(color: _accent, fontWeight: FontWeight.bold)),
              ),
              Expanded(child: _richLine(bulletMatch.group(1)!, bodyStyle)),
            ],
          ),
        ));
        continue;
      }

      // Numbered list
      final numMatch = RegExp(r'^(\d+)\.\s+(.*)$').firstMatch(trimmed);
      if (numMatch != null) {
        widgets.add(Padding(
          padding: EdgeInsets.only(left: indentPad + 2, top: 2, bottom: 2),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(
                width: 24,
                child: Text(
                  '${numMatch.group(1)}.',
                  style: bodyStyle.copyWith(color: _accent, fontWeight: FontWeight.w600),
                ),
              ),
              Expanded(child: _richLine(numMatch.group(2)!, bodyStyle)),
            ],
          ),
        ));
        continue;
      }

      // Normal paragraph line
      widgets.add(Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: _richLine(trimmed, bodyStyle),
      ));
    }

    if (inCode) flushCode();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: widgets,
    );
  }
}

/// Full-screen Note Viewer (Read Mode) with clean Markdown rendering,
/// optional lock gating (reveal/copy requires biometric/PIN), pin & trash actions.
class ProNoteViewerScreen extends StatefulWidget {
  final Map<String, dynamic> note;
  final Future<bool> Function(String action) verifyBefore;
  final Future<void> Function(String text, String label) onCopySensitive;
  final Future<void> Function(Map<String, dynamic> updated) onUpdate;
  final Future<void> Function() onEdit;
  final Future<void> Function() onDelete;

  const ProNoteViewerScreen({
    super.key,
    required this.note,
    required this.verifyBefore,
    required this.onCopySensitive,
    required this.onUpdate,
    required this.onEdit,
    required this.onDelete,
  });

  @override
  State<ProNoteViewerScreen> createState() => _ProNoteViewerScreenState();
}

class _ProNoteViewerScreenState extends State<ProNoteViewerScreen> {
  late Map<String, dynamic> _note;
  late bool _revealed;

  @override
  void initState() {
    super.initState();
    _note = Map<String, dynamic>.from(widget.note);
    final isLocked = _note['locked'] != false; // locked by default for safety
    _revealed = !isLocked;
  }

  String get _content => cleanNoteHtml((_note['content'] ?? _note['body'] ?? '').toString());
  List<String> get _tags {
    final t = _note['tags'];
    if (t is List) return t.map((e) => e.toString()).where((e) => e.trim().isNotEmpty).toList();
    return [];
  }

  Future<void> _toggleCheckbox(int lineIndex) async {
    final lines = _content.split('\n');
    if (lineIndex < 0 || lineIndex >= lines.length) return;
    final line = lines[lineIndex];
    if (line.contains('[ ]')) {
      lines[lineIndex] = line.replaceFirst('[ ]', '[x]');
    } else if (line.contains('[x]') || line.contains('[X]')) {
      lines[lineIndex] = line.replaceFirst(RegExp(r'\[[xX]\]'), '[ ]');
    } else {
      return;
    }
    final updated = {
      ..._note,
      'content': lines.join('\n'),
      'updatedAt': DateTime.now().millisecondsSinceEpoch,
    };
    setState(() => _note = updated);
    await widget.onUpdate(updated);
  }

  Future<void> _togglePin() async {
    final updated = {
      ..._note,
      'pinned': !(_note['pinned'] == true),
      'updatedAt': DateTime.now().millisecondsSinceEpoch,
    };
    setState(() => _note = updated);
    await widget.onUpdate(updated);
  }

  Future<void> _reveal() async {
    if (_revealed) {
      setState(() => _revealed = false);
      return;
    }
    final ok = await widget.verifyBefore('reveal note');
    if (ok && mounted) setState(() => _revealed = true);
  }

  Future<void> _copy() async {
    final ok = await widget.verifyBefore('copy note');
    if (ok) await widget.onCopySensitive(_content, 'Note copied');
  }

  @override
  Widget build(BuildContext context) {
    final folder = (_note['folder'] ?? '').toString().trim();
    final isLocked = _note['locked'] != false;

    return Scaffold(
      backgroundColor: _pnCream,
      appBar: AppBar(
        backgroundColor: _pnCream,
        title: Text(
          (_note['title'] ?? 'Note').toString(),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontWeight: FontWeight.w700),
        ),
        actions: [
          IconButton(
            tooltip: _note['pinned'] == true ? 'Unpin' : 'Pin',
            icon: Icon(_note['pinned'] == true ? Icons.push_pin : Icons.push_pin_outlined, color: _pnGold),
            onPressed: _togglePin,
          ),
          IconButton(
            tooltip: 'Edit',
            icon: const Icon(Icons.edit_outlined),
            onPressed: () async {
              Navigator.pop(context);
              await widget.onEdit();
            },
          ),
          PopupMenuButton<String>(
            onSelected: (v) async {
              if (v == 'copy') await _copy();
              if (v == 'delete') {
                Navigator.pop(context);
                await widget.onDelete();
              }
            },
            itemBuilder: (_) => const [
              PopupMenuItem(value: 'copy', child: Text('Copy note')),
              PopupMenuItem(value: 'delete', child: Text('Move to trash')),
            ],
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
        children: [
          if (folder.isNotEmpty || _tags.isNotEmpty || isLocked)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Wrap(
                spacing: 8,
                runSpacing: 6,
                children: [
                  if (isLocked)
                    Chip(
                      avatar: const Icon(Icons.lock, size: 15, color: _pnGold),
                      label: const Text('Protected', style: TextStyle(fontSize: 12)),
                      backgroundColor: Colors.white,
                      side: const BorderSide(color: _pnBorder),
                      visualDensity: VisualDensity.compact,
                    ),
                  if (folder.isNotEmpty)
                    Chip(
                      avatar: const Icon(Icons.folder_outlined, size: 15, color: _pnGold),
                      label: Text(folder, style: const TextStyle(fontSize: 12)),
                      backgroundColor: Colors.white,
                      side: const BorderSide(color: _pnBorder),
                      visualDensity: VisualDensity.compact,
                    ),
                  ..._tags.map((t) => Chip(
                        label: Text('#$t', style: const TextStyle(fontSize: 12)),
                        backgroundColor: const Color(0xFFF3EBD6),
                        side: BorderSide.none,
                        visualDensity: VisualDensity.compact,
                      )),
                ],
              ),
            ),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: _revealed
                  ? SelectionArea(
                      child: ProNoteMarkdown(
                        content: _content,
                        onToggleCheckbox: _toggleCheckbox,
                      ),
                    )
                  : Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const SizedBox(height: 16),
                        Icon(Icons.lock_outline, size: 44, color: _pnGold.withOpacity(.7)),
                        const SizedBox(height: 10),
                        const Text(
                          'Note content is locked',
                          style: TextStyle(fontWeight: FontWeight.w600, fontSize: 16),
                        ),
                        const SizedBox(height: 4),
                        const Text(
                          'Verify with fingerprint or PIN to read this note.',
                          style: TextStyle(color: Colors.grey, fontSize: 13),
                        ),
                        const SizedBox(height: 16),
                        FilledButton.icon(
                          onPressed: _reveal,
                          icon: const Icon(Icons.visibility),
                          label: const Text('Reveal note'),
                        ),
                        const SizedBox(height: 10),
                      ],
                    ),
            ),
          ),
          const SizedBox(height: 14),
          if (_revealed)
            Row(
              children: [
                if (isLocked) ...[
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: _reveal,
                      icon: const Icon(Icons.visibility_off),
                      label: const Text('Hide'),
                    ),
                  ),
                  const SizedBox(width: 12),
                ],
                Expanded(
                  child: FilledButton.icon(
                    onPressed: _copy,
                    icon: const Icon(Icons.copy),
                    label: const Text('Copy note'),
                  ),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

/// Full-screen Pro Notes Editor with Write/Preview tabs, compact Markdown
/// formatting toolbar, folder, tags, pin, and lock toggle.
class ProNoteEditorScreen extends StatefulWidget {
  final Map<String, dynamic>? item;
  final List<String> existingFolders;

  const ProNoteEditorScreen({
    super.key,
    this.item,
    this.existingFolders = const [],
  });

  @override
  State<ProNoteEditorScreen> createState() => _ProNoteEditorScreenState();
}

class _ProNoteEditorScreenState extends State<ProNoteEditorScreen> {
  late final TextEditingController _title;
  late final TextEditingController _content;
  late final TextEditingController _folder;
  late final TextEditingController _tags;
  late bool _pinned;
  late bool _locked;
  bool _preview = false;

  @override
  void initState() {
    super.initState();
    final it = widget.item;
    _title = TextEditingController(text: (it?['title'] ?? '').toString());
    _content = TextEditingController(text: cleanNoteHtml((it?['content'] ?? it?['body'] ?? '').toString()));
    _folder = TextEditingController(text: (it?['folder'] ?? '').toString());
    final rawTags = it?['tags'];
    _tags = TextEditingController(
      text: rawTags is List ? rawTags.map((e) => e.toString()).join(', ') : '',
    );
    _pinned = it?['pinned'] == true;
    _locked = it?['locked'] != false;
  }

  @override
  void dispose() {
    _title.dispose();
    _content.dispose();
    _folder.dispose();
    _tags.dispose();
    super.dispose();
  }

  void _wrapSelection(String prefix, String suffix) {
    final text = _content.text;
    final sel = _content.selection;
    final start = sel.isValid ? sel.start : text.length;
    final end = sel.isValid ? sel.end : text.length;
    final selected = text.substring(start, end);
    final replacement = '$prefix$selected$suffix';
    _content.value = TextEditingValue(
      text: text.replaceRange(start, end, replacement),
      selection: TextSelection.collapsed(
        offset: start + prefix.length + selected.length + (selected.isEmpty ? 0 : suffix.length),
      ),
    );
  }

  void _insertLinePrefix(String prefix) {
    final text = _content.text;
    final sel = _content.selection;
    final pos = sel.isValid ? sel.start : text.length;
    final lineStart = pos == 0 ? 0 : text.lastIndexOf('\n', pos - 1) + 1;
    _content.value = TextEditingValue(
      text: text.replaceRange(lineStart, lineStart, prefix),
      selection: TextSelection.collapsed(offset: pos + prefix.length),
    );
  }


  Future<void> _pasteFromClipboard() async {
    final data = await Clipboard.getData('text/plain');
    final clip = cleanNoteHtml(data?.text ?? '');
    if (clip.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Clipboard khali hai'), behavior: SnackBarBehavior.floating),
        );
      }
      return;
    }
    final text = _content.text;
    final sel = _content.selection;
    final start = sel.isValid ? sel.start : text.length;
    final end = sel.isValid ? sel.end : text.length;
    _content.value = TextEditingValue(
      text: text.replaceRange(start, end, clip),
      selection: TextSelection.collapsed(offset: start + clip.length),
    );
    if (mounted) setState(() => _preview = false);
  }

  Future<void> _copyAll() async {
    if (_content.text.trim().isEmpty) return;
    await Clipboard.setData(ClipboardData(text: cleanNoteHtml(_content.text)));
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Note copied'), behavior: SnackBarBehavior.floating),
      );
    }
  }

  void _save() {
    if (_title.text.trim().isEmpty && _content.text.trim().isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Note khali hai'), behavior: SnackBarBehavior.floating),
      );
      return;
    }
    final tagsList = _tags.text
        .split(',')
        .map((e) => e.trim())
        .where((e) => e.isNotEmpty)
        .toSet()
        .toList();
    final now = DateTime.now().millisecondsSinceEpoch;
    final data = <String, dynamic>{
      ...?widget.item,
      'id': widget.item?['id'] ?? now.toString(),
      'title': _title.text.trim().isEmpty ? 'Note' : _title.text.trim(),
      'content': _content.text,
      'format': 'markdown',
      'folder': _folder.text.trim(),
      'tags': tagsList,
      'pinned': _pinned,
      'locked': _locked,
      'createdAt': widget.item?['createdAt'] ?? now,
      'updatedAt': now,
    };
    Navigator.pop(context, data);
  }

  Widget _toolBtn(String label, VoidCallback onTap, {FontWeight? weight, FontStyle? style}) {
    return Padding(
      padding: const EdgeInsets.only(right: 6),
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: _pnBorder),
          ),
          child: Text(label, style: TextStyle(fontWeight: weight ?? FontWeight.w600, fontStyle: style, fontSize: 13)),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: _pnCream,
      appBar: AppBar(
        backgroundColor: _pnCream,
        title: Text(widget.item == null ? 'New note' : 'Edit note', style: const TextStyle(fontWeight: FontWeight.w700)),
        actions: [
          IconButton(
            tooltip: 'Paste',
            icon: const Icon(Icons.content_paste),
            onPressed: _pasteFromClipboard,
          ),
          IconButton(
            tooltip: 'Copy note',
            icon: const Icon(Icons.copy),
            onPressed: _copyAll,
          ),
          TextButton(
            onPressed: () => setState(() => _preview = !_preview),
            child: Text(_preview ? 'Write' : 'Preview'),
          ),
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: FilledButton(
              onPressed: _save,
              child: const Text('Save'),
            ),
          ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 20),
              children: [
                TextField(
                  controller: _title,
                  style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
                  decoration: const InputDecoration(labelText: 'Title', prefixIcon: Icon(Icons.title)),
                ),
                const SizedBox(height: 12),
                if (_preview)
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: _content.text.trim().isEmpty
                          ? const Text('Nothing to preview yet.', style: TextStyle(color: Colors.grey))
                          : ProNoteMarkdown(content: _content.text),
                    ),
                  )
                else
                  TextField(
                    controller: _content,
                    minLines: 8,
                    maxLines: null,
                    decoration: const InputDecoration(
                      labelText: 'Note (Markdown supported)',
                      alignLabelWithHint: true,
                    ),
                  ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _folder,
                        decoration: const InputDecoration(labelText: 'Folder', prefixIcon: Icon(Icons.folder_outlined)),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: _tags,
                        decoration: const InputDecoration(labelText: 'Tags (a, b)', prefixIcon: Icon(Icons.tag)),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Pin note'),
                  value: _pinned,
                  onChanged: (v) => setState(() => _pinned = v),
                ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Lock note (fingerprint / PIN to reveal)'),
                  value: _locked,
                  onChanged: (v) => setState(() => _locked = v),
                ),
              ],
            ),
          ),
          if (!_preview)
            SafeArea(
              top: false,
              child: Container(
                height: 46,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                decoration: const BoxDecoration(
                  color: Color(0xFFF3ECDC),
                  border: Border(top: BorderSide(color: _pnBorder)),
                ),
                child: ListView(
                  scrollDirection: Axis.horizontal,
                  children: [
                    _toolBtn('H1', () => _insertLinePrefix('# ')),
                    _toolBtn('H2', () => _insertLinePrefix('## ')),
                    _toolBtn('B', () => _wrapSelection('**', '**'), weight: FontWeight.w800),
                    _toolBtn('I', () => _wrapSelection('*', '*'), style: FontStyle.italic),
                    _toolBtn('• List', () => _insertLinePrefix('- ')),
                    _toolBtn('☐ Task', () => _insertLinePrefix('- [ ] ')),
                    _toolBtn('❝ Quote', () => _insertLinePrefix('> ')),
                    _toolBtn('Code', () => _wrapSelection('`', '`')),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}
