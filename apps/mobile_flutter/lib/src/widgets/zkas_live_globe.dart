import 'dart:convert';
import 'dart:math' as math;
import 'dart:ui' show PointMode;

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';

import '../services/zkas_live_feed.dart';
import 'zkas_live_dag.dart';

const _rad = math.pi / 180;
const _stageTop = Color(0xFF112737), _stageBase = Color(0xFF070F1E);
const _bright = Color(0xFFE2F6FC);

class _Vec {
  const _Vec(this.x, this.y, this.z);
  factory _Vec.geo(ZkasGeoPoint point) {
    final latitude = point.lat * _rad, longitude = point.lon * _rad;
    final c = math.cos(latitude);
    return _Vec(
      c * math.sin(longitude),
      math.sin(latitude),
      c * math.cos(longitude),
    );
  }
  final double x, y, z;
}

List<_Vec>? _landCache;
Future<List<_Vec>> _land() async {
  if (_landCache case final cached?) return cached;
  try {
    final asset = await rootBundle.load('assets/zkas_explorer/landdots.json');
    final data = jsonDecode(
      utf8.decode(
        asset.buffer.asUint8List(asset.offsetInBytes, asset.lengthInBytes),
      ),
    );
    if (data is! List) return <_Vec>[];
    // Thin the baked point cloud evenly, to keep mobile painting bounded.
    final stride = math.max(1, (data.length / 1900).ceil());
    final points = [
      for (var i = 0; i < data.length; i += stride)
        if (data[i] is List && (data[i] as List).length == 2)
          if (ZkasGeoPoint.read(data[i][0], data[i][1]) case final point?)
            _Vec.geo(point),
    ];
    if (points.isNotEmpty) _landCache = List.unmodifiable(points);
    return points;
  } catch (_) {
    return <_Vec>[];
  }
}

final _grids = <List<_Vec>>[
  for (var lat = -60; lat <= 60; lat += 30)
    [
      for (var lon = -180; lon <= 180; lon += 5)
        _Vec.geo(ZkasGeoPoint(lat.toDouble(), lon.toDouble())),
    ],
  for (var lon = -150; lon <= 180; lon += 30)
    [
      for (var lat = -90; lat <= 90; lat += 5)
        _Vec.geo(ZkasGeoPoint(lat.toDouble(), lon.toDouble())),
    ],
];

class _GlobePose extends ChangeNotifier {
  double lon = -17 * _rad, lat = 24 * _rad, pulse = 1;
  void update(double longitude, double latitude, double eventProgress) {
    lon = longitude;
    lat = latitude.clamp(-.95, .95).toDouble();
    pulse = eventProgress.clamp(0, 1).toDouble();
    notifyListeners();
  }
}

class _View {
  _View(Size size, _GlobePose pose)
    : center = Offset(size.width * .5, size.height * .5),
      radius = math.min(size.width, size.height) * .44,
      c = math.cos(pose.lon),
      s = math.sin(pose.lon),
      v = math.cos(pose.lat),
      u = math.sin(pose.lat);
  final Offset center;
  final double radius, c, s, v, u;

  (Offset, double) project(_Vec p) {
    final edge = p.z * c + p.x * s;
    final x = p.x * c - p.z * s;
    final y = p.y * v - edge * u;
    return (center + Offset(x * radius, -y * radius), p.y * u + edge * v);
  }
}

class ZkasGlobeStage extends StatefulWidget {
  const ZkasGlobeStage({
    super.key,
    required this.map,
    required this.height,
    required this.live,
    this.motion = true,
    this.latest,
    this.onBlock,
  });
  final ZkasMapSnapshot map;
  final double height;
  final bool live, motion;
  final ZkasLiveBlock? latest;
  final ValueChanged<String>? onBlock;
  @override
  State<ZkasGlobeStage> createState() => _ZkasGlobeStageState();
}

class _ZkasGlobeStageState extends State<ZkasGlobeStage>
    with SingleTickerProviderStateMixin {
  final _pose = _GlobePose();
  late final Ticker _ticker = createTicker(_frame);
  List<_Vec> _dots = const [], _peers = const [];
  List<(ZkasMapCountry, _Vec)> _countries = const [];
  Duration? _lastFrame;
  bool _rotating = true, _dragging = false, _reduce = false;
  ZkasMapCountry? _selected;

  @override
  void initState() {
    super.initState();
    _readMap();
    _land().then((land) {
      if (mounted) setState(() => _dots = land);
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _reduce =
        MediaQuery.disableAnimationsOf(context) || !TickerMode.of(context);
    _updateTicker();
  }

  @override
  void didUpdateWidget(covariant ZkasGlobeStage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.map != widget.map) _readMap();
    if (oldWidget.latest?.hash != null &&
        widget.latest != null &&
        oldWidget.latest!.hash != widget.latest!.hash &&
        widget.live &&
        !_reduce) {
      _pose.update(_pose.lon, _pose.lat, 0);
    }
    _updateTicker();
  }

  void _readMap() {
    _peers = widget.map.peers.map(_Vec.geo).toList();
    _countries = [
      for (final country in widget.map.countries)
        if (country.location case final location?)
          (country, _Vec.geo(location)),
    ];
    if (_selected != null) {
      final name = _selected!.name;
      _selected = widget.map.countries.where((c) => c.name == name).firstOrNull;
    }
  }

  void _updateTicker() {
    final run =
        widget.motion &&
        !_reduce &&
        ((_rotating && !_dragging) || _pose.pulse < 1);
    if (run && !_ticker.isActive) {
      _lastFrame = null;
      _ticker.start();
    } else if (!run && _ticker.isActive) {
      _ticker.stop();
    }
  }

  void _frame(Duration elapsed) {
    final last = _lastFrame;
    if (last == null) {
      _lastFrame = elapsed;
      return;
    }
    final delta = elapsed - last;
    if (delta.inMicroseconds < 32500) return;
    _lastFrame = elapsed;
    final dt = math.min(.08, delta.inMicroseconds / 1000000);
    _pose.update(
      (_pose.lon + (_rotating && !_dragging ? .13 * dt : 0)) % (2 * math.pi),
      _pose.lat,
      _pose.pulse + dt * .7,
    );
    if (!_rotating && _pose.pulse >= 1) _updateTicker();
  }

  void _select(TapUpDetails event, Size size) {
    final view = _View(size, _pose);
    var closest = 25.0;
    ZkasMapCountry? selected;
    for (final (country, direction) in _countries) {
      final (p, z) = view.project(direction);
      if (z <= .05) continue;
      final distance = (event.localPosition - p).distance;
      if (distance < closest) {
        closest = distance;
        selected = country;
      }
    }
    setState(() {
      _selected = selected;
      if (selected != null) _rotating = false;
    });
    _updateTicker();
  }

  @override
  void dispose() {
    _ticker.dispose();
    _pose.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final color = zkasStageAccent(context);
    final labelFont = Theme.of(context).textTheme.labelSmall?.fontFamily;
    final headline = _selected;
    final block = widget.latest;
    return ClipRRect(
      borderRadius: BorderRadius.circular(17),
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: const LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [_stageTop, _stageBase, Color(0xFF071F25)],
          ),
          borderRadius: BorderRadius.circular(17),
          border: Border.all(color: color.withValues(alpha: .28)),
        ),
        child: Column(
          children: [
            SizedBox(
              height: widget.height,
              child: LayoutBuilder(
                builder: (_, bounds) {
                  final size = Size(bounds.maxWidth, bounds.maxHeight);
                  return Stack(
                    fit: StackFit.expand,
                    children: [
                      Semantics(
                        label: 'Rotating globe of observed ZKAS nodes and countries',
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTapUp: (event) => _select(event, size),
                          onHorizontalDragStart: (_) {
                            _dragging = true;
                            _rotating = false;
                            _updateTicker();
                            setState(() {});
                          },
                          onHorizontalDragUpdate: (event) {
                            _pose.update(
                              (_pose.lon - event.delta.dx * .014) %
                                  (2 * math.pi),
                              _pose.lat - event.delta.dy * .010,
                              _pose.pulse,
                            );
                          },
                          onHorizontalDragEnd: (_) {
                            _dragging = false;
                            _updateTicker();
                          },
                          onHorizontalDragCancel: () {
                            _dragging = false;
                            _updateTicker();
                          },
                          child: RepaintBoundary(
                            child: CustomPaint(
                              key: ValueKey(
                                _dots.isEmpty
                                    ? 'zkas-map-grid'
                                    : 'zkas-map-continents',
                              ),
                              painter: _GlobePainter(
                                _pose,
                                color,
                                _dots,
                                _peers,
                                _countries,
                                headline?.name,
                                labelFont,
                              ),
                            ),
                          ),
                        ),
                      ),
                      Positioned(
                        top: 4,
                        right: 4,
                        child: Material(
                          color: _stageBase.withValues(alpha: .78),
                          shape: const CircleBorder(),
                          child: IconButton(
                            tooltip: _rotating
                                ? 'Pause globe rotation'
                                : 'Resume globe rotation',
                            color: color,
                            onPressed: _reduce
                                ? null
                                : () {
                                    setState(() => _rotating = !_rotating);
                                    _updateTicker();
                                  },
                            icon: Icon(
                              _rotating
                                  ? Icons.pause_rounded
                                  : Icons.play_arrow_rounded,
                              size: 19,
                            ),
                          ),
                        ),
                      ),
                    ],
                  );
                },
              ),
            ),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.fromLTRB(13, 9, 13, 10),
              decoration: const BoxDecoration(
                border: Border(top: BorderSide(color: Color(0xFF243C48))),
                color: Color(0x7710202A),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    headline == null
                        ? 'Drag to rotate · tap a country'
                        : '${headline.name} · ${zkasInteger(headline.count)} observed nodes',
                    style: const TextStyle(
                      color: _bright,
                      fontWeight: FontWeight.w700,
                      fontSize: 12,
                    ),
                  ),
                  if (block != null && widget.onBlock != null)
                    InkWell(
                      onTap: () => widget.onBlock!(block.hash),
                      child: Padding(
                        padding: const EdgeInsets.only(top: 7, bottom: 3),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Flexible(
                              child: Text(
                                'Latest block · ${zkasInteger(block.blue)}',
                                style: TextStyle(color: color, fontSize: 12),
                              ),
                            ),
                            const SizedBox(width: 4),
                            Icon(
                              Icons.north_east_rounded,
                              color: color,
                              size: 12,
                            ),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _GlobePainter extends CustomPainter {
  _GlobePainter(
    this.pose,
    this.color,
    this.land,
    this.peers,
    this.countries,
    this.selected,
    this.labelFont,
  ) : super(repaint: pose);
  final _GlobePose pose;
  final Color color;
  final List<_Vec> land, peers;
  final List<(ZkasMapCountry, _Vec)> countries;
  final String? selected;
  final String? labelFont;
  static const _sea = Color(0xFF071A2C);

  @override
  void paint(Canvas canvas, Size size) {
    final view = _View(size, pose);
    final center = view.center, radius = view.radius;
    final sphere = Rect.fromCircle(center: center, radius: radius);
    canvas.drawCircle(
      center,
      radius * 1.01,
      Paint()
        ..color = color.withValues(alpha: .27)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 13),
    );
    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..shader = RadialGradient(
          center: const Alignment(-.28, -.36),
          radius: .96,
          colors: [const Color(0xFF1A3448), _sea, const Color(0xFF0B2731)],
          stops: const [0, .66, 1],
        ).createShader(sphere),
    );
    final grid = Paint()
      ..color = color.withValues(alpha: .12)
      ..style = PaintingStyle.stroke
      ..strokeWidth = .65;
    for (final row in _grids) {
      final path = Path();
      var previousVisible = false;
      for (final vector in row) {
        final (p, z) = view.project(vector);
        if (z < .006) {
          previousVisible = false;
          continue;
        }
        if (!previousVisible) {
          path.moveTo(p.dx, p.dy);
        } else {
          path.lineTo(p.dx, p.dy);
        }
        previousVisible = true;
      }
      canvas.drawPath(path, grid);
    }
    final front = <Offset>[], edge = <Offset>[];
    for (final vector in land) {
      final (p, z) = view.project(vector);
      if (z > .32) {
        front.add(p);
      } else if (z > .035) {
        edge.add(p);
      }
    }
    canvas.drawPoints(
      PointMode.points,
      front,
      Paint()
        ..color = color.withValues(alpha: .30)
        ..strokeWidth = 1.4
        ..strokeCap = StrokeCap.round,
    );
    canvas.drawPoints(
      PointMode.points,
      edge,
      Paint()
        ..color = color.withValues(alpha: .15)
        ..strokeWidth = 1.1
        ..strokeCap = StrokeCap.round,
    );
    final publicPoints = <Offset>[
      for (final vector in peers)
        if (view.project(vector) case (final point, final z) when z > .05)
          point,
    ];
    canvas.drawPoints(
      PointMode.points,
      publicPoints,
      Paint()
        ..color = color.withValues(alpha: .22)
        ..strokeWidth = 6
        ..strokeCap = StrokeCap.round
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 2),
    );
    canvas.drawPoints(
      PointMode.points,
      publicPoints,
      Paint()
        ..color = _bright.withValues(alpha: .83)
        ..strokeWidth = 2.8
        ..strokeCap = StrokeCap.round,
    );

    final reserved = <Rect>[];
    for (final (country, vector) in countries) {
      final (p, z) = view.project(vector);
      if (z < .08) continue;
      final large = country.name == selected;
      final r = math.min(7.5, 2.4 + math.sqrt(country.count) * .73);
      canvas.drawCircle(
        p,
        r + 2.4,
        Paint()..color = color.withValues(alpha: .19),
      );
      canvas.drawCircle(
        p,
        r,
        Paint()..color = large ? _bright : color.withValues(alpha: .73),
      );
      if (country.code.isEmpty ||
          (!large && (country.count < 2 || reserved.length >= 5 || z < .29)))
        continue;
      final left = p.dx + 7;
      final label = Rect.fromLTWH(left, p.dy - 17, 44, 15);
      if (label.right > size.width - 3 ||
          (!large && reserved.any((r) => r.overlaps(label.inflate(2)))))
        continue;
      reserved.add(label);
      final text = TextPainter(
        text: TextSpan(
          text: '${country.code} ${country.count}',
          style: TextStyle(
            color: large ? _bright : color,
            fontSize: 9,
            fontWeight: FontWeight.w800,
            fontFamily: labelFont,
          ),
        ),
        textDirection: TextDirection.ltr,
      )..layout(maxWidth: 42);
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromLTWH(label.left, label.top, text.width + 8, 15),
          const Radius.circular(4),
        ),
        Paint()..color = _stageBase.withValues(alpha: .90),
      );
      text.paint(canvas, label.topLeft + const Offset(4, 2));
      text.dispose();
    }
    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.1
        ..color = color.withValues(alpha: .49),
    );
    if (pose.pulse < 1) {
      canvas.drawCircle(
        center,
        radius * (1 + pose.pulse * .12),
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.4
          ..color = color.withValues(alpha: (1 - pose.pulse) * .5),
      );
    }
  }

  @override
  bool shouldRepaint(_GlobePainter oldDelegate) =>
      oldDelegate.land != land ||
      oldDelegate.peers != peers ||
      oldDelegate.countries != countries ||
      oldDelegate.selected != selected ||
      oldDelegate.color != color ||
      oldDelegate.labelFont != labelFont;
}
