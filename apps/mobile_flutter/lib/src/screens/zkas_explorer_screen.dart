import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/zkas_amount.dart';
import '../services/zkas_explorer_api.dart';
import '../services/zkas_live_feed.dart';
import '../theme.dart';
import '../widgets/hub21_material.dart';
import '../widgets/zkas_live_dag.dart';
import '../widgets/zkas_live_globe.dart';

typedef _Row = Map<String, dynamic>;
_Row _map(Object? any) => any is _Row ? any : const {};
List<_Row> _rows(Object? any) =>
    any is List ? any.whereType<_Row>().toList() : const [];
List<String> _hashes(Object? any) => any is List
    ? any.whereType<String>().where(zkasHash.hasMatch).toList()
    : const [];
String _count(Object? n) {
  final s = n?.toString() ?? '—';
  return RegExp(r'^\d+$').hasMatch(s)
      ? s.replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',')
      : s;
}

String _short(String hash) => hash.length > 16
    ? '${hash.substring(0, 7)}…${hash.substring(hash.length - 7)}'
    : hash;
String _work(Object? value) => value is num && value.isFinite && value > 0
    ? '${(value / 1e15).toStringAsFixed(2)} PH/s'
    : '—';
String _time(Object? value) {
  final time = int.tryParse(value.toString());
  if (time == null || time < 0 || time > 8640000000000000) return '—';
  return DateTime.fromMillisecondsSinceEpoch(
        time,
        isUtc: true,
      ).toIso8601String().split('.').first.replaceFirst('T', ' ') +
      ' UTC';
}

class ZkasExplorerScreen extends StatefulWidget {
  const ZkasExplorerScreen({super.key, this.initialHash, this.api});
  final String? initialHash;
  final ZkasExplorerApi? api;
  @override
  State<ZkasExplorerScreen> createState() => _ZkasExplorerScreenState();
}

class _ZkasExplorerScreenState extends State<ZkasExplorerScreen>
    with WidgetsBindingObserver {
  late final _api = widget.api ?? ZkasExplorerApi();
  late final _feed = ZkasLiveFeed(_api);
  late final _search = TextEditingController(text: widget.initialHash ?? '');
  final _panels = <String, Object?>{};
  final _stale = <String>{};
  Timer? _timer;
  final _inFlight = <String>{};
  bool _lookupBusy = false, _foreground = true;
  ModalRoute<void>? _fullscreen;
  String? _error;
  int _ticker = 0, _shown = 10;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final actualState = WidgetsBinding.instance.lifecycleState;
    _foreground =
        actualState == null || actualState == AppLifecycleState.resumed;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(_refresh(all: true));
    });
    _timer = Timer.periodic(const Duration(seconds: 2), (_) {
      unawaited(_refresh(all: ++_ticker % 15 == 0));
    });
    if (widget.initialHash != null)
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) unawaited(_lookup());
      });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    _search.dispose();
    _feed.dispose();
    if (widget.api == null) _api.close();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    if (!_foreground) {
      _feed.setLivePolling(false);
    } else {
      unawaited(_refresh(all: true));
    }
  }

  bool get _dashboardCurrent => ModalRoute.of(context)?.isCurrent == true;

  Future<void> _refresh({bool all = false}) async {
    if (!mounted) return;
    final active =
        _foreground && (_dashboardCurrent || _fullscreen?.isCurrent == true);
    _feed.setLivePolling(active);
    if (!active) return;
    await Future.wait([
      _feed.refreshBlocks(),
      if (all || _feed.lastMap == null && _ticker % 5 == 0) _feed.refreshMap(),
      if (_dashboardCurrent)
        for (final path
            in all ? ZkasExplorerApi.paths : const ['info/blockdag'])
          if (path != 'blocks/recent' && path != 'info/nodes')
            _refreshPanel(path),
    ]);
  }

  Future<void> _refreshPanel(String path) async {
    if (!_inFlight.add(path)) return;
    try {
      final value = await _api.panel(path);
      if (mounted)
        setState(() {
          _panels[path] = value;
          _stale.remove(path);
        });
    } catch (_) {
      if (mounted) setState(() => _stale.add(path));
    } finally {
      _inFlight.remove(path);
    }
  }

  Future<void> _openLive({required bool globe}) async {
    final route = MaterialPageRoute<void>(
      builder: (_) => globe
          ? ZkasNetworkMapScreen(
              countries: const [],
              feed: _feed,
              onBlock: (hash) => _detail('blocks', hash),
            )
          : _ZkasFullDag(
              feed: _feed,
              onBlock: (hash) => _detail('blocks', hash),
            ),
    );
    _fullscreen = route;
    final closed = Navigator.of(context).push(route);
    unawaited(_refresh(all: true));
    await closed;
    if (!mounted) return;
    if (identical(_fullscreen, route)) _fullscreen = null;
    unawaited(_refresh(all: true));
  }

  Future<void> _lookup() async {
    if (_lookupBusy) return;
    final hash = _search.text.trim().toLowerCase();
    if (!zkasHash.hasMatch(hash)) {
      setState(
        () =>
            _error = 'Enter a full 64-character block hash or transaction ID.',
      );
      return;
    }
    setState(() {
      _lookupBusy = true;
      _error = null;
    });
    try {
      final tx = await _api.detail('transactions', hash);
      if (!mounted) return;
      if (tx != null) {
        _detail('transactions', hash, tx);
        return;
      }
      final block = await _api.detail('blocks', hash);
      if (!mounted) return;
      if (block != null) {
        _detail('blocks', hash, block);
        return;
      }
      setState(() => _error = 'Not indexed by the public ZKAS explorer.');
    } catch (_) {
      if (mounted)
        setState(() => _error = 'ZKAS lookup is unavailable. Try again.');
    } finally {
      if (mounted) setState(() => _lookupBusy = false);
    }
  }

  void _detail(String category, String hash, [_Row? initial]) {
    Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => _ZkasDetail(
          api: _api,
          category: category,
          hash: hash,
          initial: initial,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) =>
      ListenableBuilder(listenable: _feed, builder: _buildDashboard);

  Widget _buildDashboard(BuildContext context, Widget? child) {
    final chain = _map(_panels['info/blockdag']),
        peers = _map(_panels['info/network']);
    final map = _feed.map;
    final pulse = _map(_panels['info/pulse']);
    final shielded = _map(_panels['info/shielded']),
        supply = _map(_panels['info/coinsupply']);
    final reduction = _map(_panels['info/halving']);
    final blocks = _feed.blocks;
    final work = pulse['workHashrateBins'] is List
        ? (pulse['workHashrateBins'] as List)
              .whereType<num>()
              .where((x) => x.isFinite && x >= 0)
              .take(450)
              .toList()
        : <num>[];
    final positive = work.where((x) => x > 0).toList();
    final mean = positive.isEmpty
        ? null
        : positive.reduce((a, b) => a + b) / positive.length;
    final rate = pulse['bps15m'];
    return Scaffold(
      appBar: AppBar(title: const Text('ZKAS BlockDAG Explorer')),
      body: RefreshIndicator(
        onRefresh: () => _refresh(all: true),
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(14),
          children: [
            TextField(
              controller: _search,
              autocorrect: false,
              onSubmitted: (_) => _lookup(),
              decoration: InputDecoration(
                hintText: 'Block hash or transaction ID',
                suffixIcon: IconButton(
                  onPressed: _lookupBusy ? null : _lookup,
                  icon: const Icon(Icons.search),
                ),
              ),
            ),
            if (_lookupBusy) const LinearProgressIndicator(),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(_error!),
              ),
            if (_stale.isNotEmpty)
              const Padding(
                padding: EdgeInsets.only(top: 8),
                child: Text(
                  'Some public data is unavailable or stale. Pull down to retry.',
                ),
              ),
            _section(
              context,
              'Live BlockDAG',
              children: [
                Wrap(
                  spacing: 9,
                  runSpacing: 7,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    ZkasLiveBadge(
                      live: _feed.blocksLive,
                      hasData: blocks.isNotEmpty,
                    ),
                    Text('${_count(shielded['noteCount'])} shielded notes'),
                  ],
                ),
                const SizedBox(height: 10),
                ZkasDagStage(
                  blocks: blocks,
                  parents: _feed.parents,
                  live: _feed.blocksLive,
                  onBlock: (hash) => _detail('blocks', hash),
                ),
                const Padding(
                  padding: EdgeInsets.only(top: 8),
                  child: Text(
                    'Tap a block to inspect it. Lines are verified direct parents within the visible window.',
                  ),
                ),
                Align(
                  alignment: Alignment.centerRight,
                  child: TextButton.icon(
                    onPressed: () => _openLive(globe: false),
                    icon: const Icon(Icons.open_in_full_rounded, size: 17),
                    label: const Text('Full BlockDAG'),
                  ),
                ),
              ],
            ),
            _section(
              context,
              'Network',
              children: [
                _fact('Virtual DAA', _count(chain['virtualDaaScore'])),
                _fact(
                  'Block rate · 15 min',
                  rate is num ? '${rate.toStringAsFixed(2)} BPS' : '—',
                ),
                _fact('Estimated hashrate · 1 hour', _work(mean)),
                _fact('Connected peers', _count(peers['connectedPeers'])),
                _fact('Transactions · 1 hour', _count(pulse['transactions1h'])),
                if (chain['sink'] is String && zkasHash.hasMatch(chain['sink']))
                  TextButton(
                    onPressed: () => _detail('blocks', chain['sink']),
                    child: Text('Open selected tip · ${_short(chain['sink'])}'),
                  ),
              ],
            ),
            _section(
              context,
              'Live network',
              children: [
                Wrap(
                  spacing: 9,
                  runSpacing: 7,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    ZkasLiveBadge(live: _feed.mapLive, hasData: map != null),
                    if (map != null)
                      Text(
                        '${_count(map.totalNodes)} observed nodes · ${_count(map.totalCountries)} countries',
                      ),
                  ],
                ),
                const SizedBox(height: 10),
                if (map == null)
                  const Text('No verified map data available.')
                else ...[
                  ZkasGlobeStage(
                    map: map,
                    height: 220,
                    motion: _feed.livePolling,
                    live: _feed.mapLive && _feed.blocksLive,
                    latest: blocks.firstOrNull,
                    onBlock: (hash) => _detail('blocks', hash),
                  ),
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton.icon(
                      onPressed: () => _openLive(globe: true),
                      icon: const Icon(Icons.open_in_full_rounded, size: 17),
                      label: const Text('Full map'),
                    ),
                  ),
                ],
              ],
            ),
            _section(
              context,
              'Network work',
              children: [
                Text('Trailing hour · ${_work(mean)}'),
                if (work.length > 1)
                  SizedBox(
                    height: 105,
                    child: CustomPaint(
                      painter: _WorkPainter(
                        work,
                        Theme.of(context).colorScheme.primary,
                      ),
                      child: const SizedBox.expand(),
                    ),
                  ),
              ],
            ),
            _section(
              context,
              'Latest blocks',
              children: [
                Text(
                  _feed.blocksLive
                      ? 'Public feed · refreshes every 2 seconds'
                      : blocks.isEmpty
                      ? 'Waiting for the public block feed'
                      : 'Feed not live · showing last public snapshot',
                ),
                if (blocks.isEmpty)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 12),
                    child: Text('No indexed blocks available yet.'),
                  ),
                for (final block in blocks.take(_shown))
                  _blockTile(block, (hash) => _detail('blocks', hash)),
                if (blocks.length > _shown)
                  TextButton(
                    onPressed: () => setState(() => _shown += 10),
                    child: const Text('Show more blocks'),
                  ),
              ],
            ),
            _section(
              context,
              'Mandatory privacy',
              children: [
                _fact('Shielded notes', _count(shielded['noteCount'])),
                _fact('Private spends', _count(shielded['nullifierCount'])),
                _fact(
                  'Current anchor',
                  _short(shielded['anchor']?.toString() ?? '—'),
                ),
                const Text(
                  'Private senders, recipients and amounts cannot be looked up publicly.',
                ),
              ],
            ),
            _section(
              context,
              'Supply',
              children: [
                _fact(
                  'In circulation',
                  zkasAmount(supply['circulatingSupply']),
                ),
                _fact(
                  'Block emission',
                  shielded['emissionPerBlock'] == null
                      ? '—'
                      : '${shielded['emissionPerBlock']} ZKAS',
                ),
                _fact(
                  'Next reduction',
                  reduction['nextHalvingDate']?.toString() ?? '—',
                ),
                const Text(
                  'ZKAS has a permanent tail emission; no fixed terminal supply.',
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

Widget _blockTile(ZkasLiveBlock block, ValueChanged<String> onBlock) =>
    ListTile(
      contentPadding: EdgeInsets.zero,
      title: Text('Blue score ${_count(block.blue)}'),
      subtitle: Text('${_short(block.hash)} · ${_time(block.timestamp)}'),
      trailing: Text('${_count(block.transactions)} tx'),
      onTap: () => onBlock(block.hash),
    );

class _ZkasFullDag extends StatelessWidget {
  const _ZkasFullDag({required this.feed, required this.onBlock});
  final ZkasLiveFeed feed;
  final ValueChanged<String> onBlock;
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('ZKAS Live BlockDAG')),
    body: ListenableBuilder(
      listenable: feed,
      builder: (context, _) => RefreshIndicator(
        onRefresh: feed.refreshBlocks,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(14),
          children: [
            _section(
              context,
              'Recent DAG window',
              children: [
                Align(
                  alignment: Alignment.centerLeft,
                  child: ZkasLiveBadge(
                    live: feed.blocksLive,
                    hasData: feed.blocks.isNotEmpty,
                  ),
                ),
                const SizedBox(height: 10),
                ZkasDagStage(
                  expanded: true,
                  blocks: feed.blocks,
                  parents: feed.parents,
                  live: feed.blocksLive,
                  onBlock: onBlock,
                ),
                const Padding(
                  padding: EdgeInsets.only(top: 8),
                  child: Text(
                    'Same-score blocks share a column. Only direct parent links verified by the explorer are drawn.',
                  ),
                ),
              ],
            ),
            _section(
              context,
              'Latest blocks',
              children: [
                if (feed.blocks.isEmpty)
                  const Text('Waiting for recent blocks')
                else
                  for (final block in feed.blocks.take(16))
                    _blockTile(block, onBlock),
              ],
            ),
          ],
        ),
      ),
    ),
  );
}

class ZkasNetworkMapScreen extends StatelessWidget {
  const ZkasNetworkMapScreen({
    super.key,
    required this.countries,
    this.feed,
    this.onBlock,
  });
  final List<Map<String, dynamic>> countries;
  final ZkasLiveFeed? feed;
  final ValueChanged<String>? onBlock;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('ZKAS network map')),
    body: SafeArea(
      top: false,
      child: feed == null
          ? _mapBody(context, ZkasMapSnapshot.countries(countries))
          : ListenableBuilder(
              listenable: feed!,
              builder: (context, _) => RefreshIndicator(
                onRefresh: feed!.refreshMap,
                child: _mapBody(context, feed!.map),
              ),
            ),
    ),
  );

  Widget _mapBody(BuildContext context, ZkasMapSnapshot? snapshot) => ListView(
    physics: const AlwaysScrollableScrollPhysics(),
    padding: const EdgeInsets.fromLTRB(16, 16, 16, 20),
    children: [
      _NetworkMapPanel(
        key: const ValueKey('zkas-map-panel'),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (feed != null) ...[
              Align(
                alignment: Alignment.centerLeft,
                child: ZkasLiveBadge(
                  live: feed!.mapLive,
                  hasData: snapshot != null,
                ),
              ),
              const SizedBox(height: 8),
            ],
            if (snapshot == null)
              const Text('No verified map data available.')
            else
              ZkasGlobeStage(
                map: snapshot,
                height: (MediaQuery.sizeOf(context).width - 72)
                    .clamp(225, 430)
                    .toDouble(),
                motion: feed?.livePolling == true,
                live: feed?.mapLive == true && feed?.blocksLive == true,
                latest: feed?.blocks.firstOrNull,
                onBlock: onBlock,
              ),
            const Padding(
              padding: EdgeInsets.only(top: 9),
              child: Text(
                'Public explorer observations. Locations are approximate; not a census of all ZKAS nodes.',
              ),
            ),
          ],
        ),
      ),
      const SizedBox(height: 12),
      _NetworkMapPanel(
        key: const ValueKey('zkas-map-country-panel'),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Observed nodes by country',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: 8),
            if (snapshot == null || snapshot.countries.isEmpty)
              const Text('No verified map data available.'),
            for (final row
                in (snapshot?.countries ?? const <ZkasMapCountry>[]).take(100))
              _fact(row.name, _count(row.count)),
          ],
        ),
      ),
    ],
  );
}

class _NetworkMapPanel extends StatelessWidget {
  const _NetworkMapPanel({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    Theme.of(context);
    if (KasVaultTheme.isDecorative) {
      return Hub21Panel(
        rim: 2.5,
        padding: const EdgeInsets.all(8),
        child: Hub21Readable(
          child: Material(type: MaterialType.transparency, child: child),
        ),
      );
    }
    return Card(
      margin: EdgeInsets.zero,
      child: Padding(padding: const EdgeInsets.all(14), child: child),
    );
  }
}

Widget _section(
  BuildContext context,
  String title, {
  required List<Widget> children,
  Key? key,
}) => Padding(
  padding: const EdgeInsets.symmetric(vertical: 6),
  child: _NetworkMapPanel(
    key: key,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(title, style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 10),
        ...children,
      ],
    ),
  ),
);

Widget _fact(String label, String value) => Padding(
  padding: const EdgeInsets.symmetric(vertical: 5),
  child: Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Expanded(child: Text(label)),
      const SizedBox(width: 8),
      Expanded(child: SelectableText(value, textAlign: TextAlign.end)),
    ],
  ),
);

class _ZkasDetail extends StatefulWidget {
  const _ZkasDetail({
    required this.api,
    required this.category,
    required this.hash,
    this.initial,
  });
  final ZkasExplorerApi api;
  final String category, hash;
  final _Row? initial;
  @override
  State<_ZkasDetail> createState() => _ZkasDetailState();
}

class _ZkasDetailState extends State<_ZkasDetail> {
  late Future<_Row?> _future = widget.initial == null
      ? widget.api.detail(widget.category, widget.hash)
      : Future.value(widget.initial);
  void _jump(String category, String hash) => Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) =>
          _ZkasDetail(api: widget.api, category: category, hash: hash),
    ),
  );

  Widget _link(String type, String id, String label) => ListTile(
    dense: true,
    contentPadding: EdgeInsets.zero,
    leading: Icon(
      type == 'blocks' ? Icons.view_in_ar_rounded : Icons.receipt_long_outlined,
      size: 20,
    ),
    title: Text(label),
    subtitle: Text(_short(id), style: const TextStyle(fontFamily: 'monospace')),
    trailing: const Icon(Icons.chevron_right_rounded),
    onTap: () => _jump(type, id),
  );

  Future<void> _copyHash() async {
    await Clipboard.setData(ClipboardData(text: widget.hash));
    if (mounted)
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            widget.category == 'blocks'
                ? 'Block hash copied'
                : 'Transaction ID copied',
          ),
        ),
      );
  }

  Widget _detailFact(String label, String value) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 7),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Text(
            label,
            style: TextStyle(
              color: Theme.of(context).colorScheme.onSurfaceVariant,
            ),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: SelectableText(
            value,
            textAlign: TextAlign.end,
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
        ),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final isBlock = widget.category == 'blocks';
    return Scaffold(
      appBar: AppBar(
        title: Text(isBlock ? 'ZKAS block' : 'ZKAS transaction'),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh),
            tooltip: 'Refresh',
            onPressed: () => setState(
              () => _future = widget.api.detail(widget.category, widget.hash),
            ),
          ),
        ],
      ),
      body: FutureBuilder<_Row?>(
        future: _future,
        builder: (context, snapshot) {
          final d = snapshot.data;
          final header = _map(d?['header']), verbose = _map(d?['verboseData']);
          final parents = _rows(header['parents'])
              .expand((x) => _hashes(x['parentHashes']))
              .toSet();
          final children = _hashes(verbose['childrenHashes']);
          final transactions = _hashes(verbose['transactionIds']);
          final containing = _hashes(d?['block_hash']);
          final accepted = d?['is_accepted'];
          return SafeArea(
            top: false,
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                _section(
                  context,
                  isBlock ? 'Block hash' : 'Transaction ID',
                  key: const ValueKey('zkas-detail-identifier'),
                  children: [
                    SelectableText(
                      widget.hash,
                      style: const TextStyle(
                        fontFamily: 'monospace',
                        height: 1.45,
                      ),
                    ),
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton.icon(
                        onPressed: _copyHash,
                        icon: const Icon(Icons.copy_rounded, size: 16),
                        label: const Text('Copy'),
                      ),
                    ),
                    if (snapshot.connectionState == ConnectionState.waiting)
                      const LinearProgressIndicator(
                        semanticsLabel: 'Loading public ZKAS details',
                      ),
                    if (snapshot.hasError)
                      const Text(
                        'Public ZKAS data is unavailable. Tap refresh to retry.',
                      )
                    else if (snapshot.connectionState == ConnectionState.done &&
                        d == null)
                      const Text('Not indexed by the public ZKAS explorer.'),
                  ],
                ),
                if (d != null)
                  _section(
                    context,
                    isBlock ? 'Block details' : 'Transaction details',
                    key: const ValueKey('zkas-detail-facts'),
                    children: [
                      if (isBlock) ...[
                        _detailFact('DAA', _count(header['daaScore'])),
                        _detailFact('Blue score', _count(header['blueScore'])),
                        _detailFact('Timestamp', _time(header['timestamp'])),
                        _detailFact(
                          'Difficulty',
                          _count(verbose['difficulty']),
                        ),
                      ] else ...[
                        _detailFact(
                          'Status',
                          accepted is! bool
                              ? '—'
                              : accepted
                              ? 'Accepted'
                              : 'Not accepted',
                        ),
                        _detailFact(
                          'Confirmations',
                          _count(d['confirmations']),
                        ),
                        _detailFact('Mass', _count(d['mass'])),
                        _detailFact('Timestamp', _time(d['block_time'])),
                        const Divider(height: 20),
                        const Text(
                          'Shielded transfer details are not public. Only public block/transaction metadata is shown.',
                        ),
                      ],
                    ],
                  ),
                if (d != null && isBlock) ...[
                  _section(
                    context,
                    'Transactions (${transactions.length})',
                    children: [
                      if (transactions.isEmpty)
                        const Text('No indexed transaction IDs.')
                      else
                        for (final id in transactions)
                          _link('transactions', id, 'Transaction'),
                    ],
                  ),
                  _section(
                    context,
                    'BlockDAG parents (${parents.length})',
                    key: const ValueKey('zkas-detail-links'),
                    children: [
                      if (parents.isEmpty && children.isEmpty)
                        const Text('No indexed parent or child links.'),
                      for (final id in parents.take(50))
                        _link('blocks', id, 'Parent block'),
                      for (final id in children.take(20))
                        _link('blocks', id, 'Child block'),
                    ],
                  ),
                ] else if (containing.isNotEmpty)
                  _section(
                    context,
                    'Containing blocks',
                    key: const ValueKey('zkas-detail-links'),
                    children: [
                      for (final id in containing.take(50))
                        _link('blocks', id, 'Block'),
                    ],
                  ),
              ],
            ),
          );
        },
      ),
    );
  }
}

class _WorkPainter extends CustomPainter {
  _WorkPainter(this.values, this.color);
  final List<num> values;
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    final high = values.reduce(math.max), low = values.reduce(math.min);
    final path = Path();
    for (var i = 0; i < values.length; i++) {
      final x = size.width * i / (values.length - 1);
      final y =
          size.height -
          6 -
          (size.height - 12) *
              (high == low ? 0.5 : (values[i] - low) / (high - low));
      if (i == 0) {
        path.moveTo(x, y);
      } else {
        path.lineTo(x, y);
      }
    }
    canvas.drawPath(
      path,
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2,
    );
  }

  @override
  bool shouldRepaint(_WorkPainter oldDelegate) =>
      oldDelegate.values != values || oldDelegate.color != color;
}
