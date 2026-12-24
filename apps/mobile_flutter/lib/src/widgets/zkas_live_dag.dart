import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../services/zkas_live_feed.dart';

Color zkasStageAccent(BuildContext context) => Color.lerp(
  const Color(0xFF62F7D5),
  Theme.of(context).colorScheme.primary,
  .27,
)!;

String zkasInteger(int? n) => n == null
    ? '—'
    : n.toString().replaceAllMapped(
        RegExp(r'\B(?=(\d{3})+(?!\d))'),
        (_) => ',',
      );

class ZkasLiveBadge extends StatelessWidget {
  const ZkasLiveBadge({super.key, required this.live, required this.hasData});
  final bool live, hasData;
  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context).colorScheme;
    final color = live ? theme.primary : theme.onSurfaceVariant;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        border: Border.all(color: color.withValues(alpha: .44)),
        color: color.withValues(alpha: .10),
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (live) ...[
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(color: color, shape: BoxShape.circle),
            ),
            const SizedBox(width: 5),
          ],
          Text(
            live
                ? 'Live'
                : hasData
                ? 'Snapshot'
                : 'Unavailable',
            style: TextStyle(
              color: color,
              fontSize: 11,
              fontWeight: FontWeight.w800,
            ),
          ),
        ],
      ),
    );
  }
}

class ZkasDagStage extends StatefulWidget {
  const ZkasDagStage({
    super.key,
    required this.blocks,
    required this.parents,
    required this.live,
    required this.onBlock,
    this.expanded = false,
  });
  final List<ZkasLiveBlock> blocks;
  final Map<String, ZkasGraphParents> parents;
  final bool live, expanded;
  final ValueChanged<String> onBlock;
  @override
  State<ZkasDagStage> createState() => _ZkasDagStageState();
}

class _ZkasDagStageState extends State<ZkasDagStage>
    with SingleTickerProviderStateMixin {
  late final _slide = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 540),
  );
  List<ZkasLiveBlock> _from = const [];

  @override
  void didUpdateWidget(covariant ZkasDagStage oldWidget) {
    super.didUpdateWidget(oldWidget);
    final old = oldWidget.blocks;
    final next = widget.blocks;
    final same =
        old.length == next.length &&
        List.generate(
          old.length,
          (i) => old[i].hash == next[i].hash,
        ).every((x) => x);
    if (same) return;
    _from = old;
    if (widget.live &&
        !MediaQuery.disableAnimationsOf(context) &&
        old.isNotEmpty) {
      _slide.forward(from: 0);
    } else {
      _slide.value = 1;
    }
  }

  @override
  void dispose() {
    _slide.dispose();
    super.dispose();
  }

  Map<String, Offset> _layout(
    List<List<ZkasLiveBlock>> groups,
    Size size,
    int columns,
  ) {
    final gap = size.width / (columns + .28);
    final centers = <String, Offset>{};
    for (final (col, blocks) in groups.indexed) {
      final x = size.width - gap * (groups.length - col - .5) - 6;
      final center = size.height * .53;
      for (final (lane, block) in blocks.indexed) {
        final dy =
            (lane - (blocks.length - 1) / 2) * math.min(59, size.height * .24);
        centers[block.hash] = Offset(x, center + dy);
      }
    }
    return centers;
  }

  @override
  Widget build(BuildContext context) {
    final accent = zkasStageAccent(context);
    final latest = widget.blocks.firstOrNull;
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(17),
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF152332), Color(0xFF07111D), Color(0xFF081E24)],
        ),
        border: Border.all(color: accent.withValues(alpha: .30)),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(17),
        child: Column(
          children: [
            SizedBox(
              height: widget.expanded ? 278 : 191,
              child: LayoutBuilder(
                builder: (_, bounds) {
                  final columns =
                      (bounds.maxWidth ~/ (widget.expanded ? 58 : 57))
                          .clamp(3, 10)
                          .toInt();
                  final size = Size(bounds.maxWidth, bounds.maxHeight);
                  final groups = zkasGraphColumns(widget.blocks, columns);
                  final target = _layout(groups, size, columns);
                  final old = _layout(
                    zkasGraphColumns(_from, columns),
                    size,
                    columns,
                  );
                  final tileWidth = math.min(48.0, size.width / columns - 5);
                  final tip = latest?.hash;
                  return AnimatedBuilder(
                    animation: _slide,
                    builder: (context, _) {
                      final t = !_slide.isAnimating
                          ? 1.0
                          : Curves.easeOutCubic.transform(_slide.value);
                      final coords = {
                        for (final entry in target.entries)
                          entry.key: Offset.lerp(
                            old[entry.key] ??
                                entry.value + const Offset(45, -15),
                            entry.value,
                            t,
                          )!,
                      };
                      return Stack(
                        fit: StackFit.expand,
                        children: [
                          CustomPaint(
                            painter: _DagGrid(coords, widget.parents, accent),
                          ),
                          if (coords.isEmpty)
                            const Center(
                              child: Text(
                                'Waiting for recent blocks',
                                textAlign: TextAlign.center,
                                style: TextStyle(color: Color(0xFFA8C5D4)),
                              ),
                            ),
                          for (final block in groups.expand((g) => g))
                            Positioned(
                              key: ValueKey(block.hash),
                              left: coords[block.hash]!.dx - tileWidth / 2,
                              top: coords[block.hash]!.dy - 23,
                              width: tileWidth,
                              height: 46,
                              child: Opacity(
                                opacity: old.containsKey(block.hash) || t == 1
                                    ? 1
                                    : .22 + .78 * t,
                                child: Semantics(
                                  button: true,
                                  label:
                                      'Open block, blue score ${block.blue}, ${block.transactions ?? 'unknown'} transactions',
                                  child: Tooltip(
                                    message:
                                        'Blue score ${zkasInteger(block.blue)} · ${block.hash.substring(0, 8)}…',
                                    child: GestureDetector(
                                      behavior: HitTestBehavior.opaque,
                                      onTap: () => widget.onBlock(block.hash),
                                      child: CustomPaint(
                                        painter: _BlockCube(
                                          accent,
                                          block.hash == tip,
                                          t,
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          IgnorePointer(
                            child: Align(
                              alignment: Alignment.topLeft,
                              child: Padding(
                                padding: const EdgeInsets.all(11),
                                child: Text(
                                  'BLUE SCORE  /  RECENT WINDOW',
                                  style: TextStyle(
                                    color: accent.withValues(alpha: .78),
                                    letterSpacing: 1.05,
                                    fontSize: 9,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      );
                    },
                  );
                },
              ),
            ),
            Container(
              padding: const EdgeInsets.fromLTRB(13, 9, 13, 10),
              decoration: const BoxDecoration(
                border: Border(top: BorderSide(color: Color(0xFF243C48))),
                color: Color(0x7710202A),
              ),
              child: Row(
                children: [
                  Icon(Icons.memory_rounded, size: 15, color: accent),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      latest == null
                          ? 'No recent block snapshot'
                          : 'Latest · ${zkasInteger(latest.blue)}  /  ${zkasInteger(latest.transactions)} tx',
                      style: const TextStyle(
                        color: Color(0xFFE0F8FD),
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  Text(
                    widget.live ? 'LIVE' : 'SNAPSHOT',
                    style: TextStyle(
                      color: widget.live ? accent : const Color(0xFFB2C4CD),
                      fontSize: 10,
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

class _DagGrid extends CustomPainter {
  const _DagGrid(this.points, this.parents, this.color);
  final Map<String, Offset> points;
  final Map<String, ZkasGraphParents> parents;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final grid = Paint()..color = color.withValues(alpha: .11);
    final axis = Paint()..color = color.withValues(alpha: .20);
    for (var y = 44.0; y < size.height; y += 24) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), grid);
    }
    for (var x = 14.0; x < size.width; x += 24) {
      canvas.drawLine(Offset(x, 41), Offset(x, size.height), grid);
    }
    canvas.drawLine(
      Offset(0, size.height * .53),
      Offset(size.width, size.height * .53),
      axis,
    );
    for (final entry in points.entries) {
      final child = entry.value;
      final parentData = parents[entry.key];
      if (parentData == null) continue;
      for (final parentHash in parentData.hashes) {
        final parent = points[parentHash];
        if (parent == null) continue;
        final selected = parentData.selected == parentHash;
        final dx = (child.dx - parent.dx) * .52;
        final path = Path()
          ..moveTo(parent.dx, parent.dy)
          ..cubicTo(
            parent.dx + dx,
            parent.dy,
            child.dx - dx,
            child.dy,
            child.dx,
            child.dy,
          );
        final line = Paint()
          ..color = color.withValues(alpha: selected ? .72 : .34)
          ..strokeWidth = selected ? 1.9 : 1.05
          ..style = PaintingStyle.stroke;
        canvas.drawPath(path, line);
      }
    }
  }

  @override
  bool shouldRepaint(_DagGrid oldDelegate) => true;
}

class _BlockCube extends CustomPainter {
  const _BlockCube(this.color, this.latest, this.motion);
  final Color color;
  final bool latest;
  final double motion;
  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width * .49, size.height * .53);
    final unit = math.min(size.width * .50, 25.0);
    final left = center.dx - unit * .55, top = center.dy - unit * .47;
    final face = Rect.fromLTWH(left, top, unit, unit);
    final d = Offset(unit * .37, -unit * .31);
    final ink = color.withValues(alpha: latest ? .94 : .66);
    Path polygon(List<Offset> pts) => Path()..addPolygon(pts, true);
    final side = polygon([
      face.topRight,
      face.topRight + d,
      face.bottomRight + d,
      face.bottomRight,
    ]);
    final roof = polygon([
      face.topLeft,
      face.topLeft + d,
      face.topRight + d,
      face.topRight,
    ]);
    final glow = Paint()
      ..color = ink.withValues(alpha: latest ? .17 + (1 - motion) * .19 : .07)
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 9);
    canvas.drawCircle(center, unit * .86, glow);
    canvas.drawPath(
      side,
      Paint()..color = Color.lerp(ink, const Color(0xFF0B3540), .54)!,
    );
    canvas.drawPath(
      roof,
      Paint()..color = Color.lerp(ink, const Color(0xFFC6FFF8), .24)!,
    );
    canvas.drawRect(
      face,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [ink, Color.lerp(ink, const Color(0xFF084050), .64)!],
        ).createShader(face),
    );
    final edge = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = .8
      ..color = const Color(0xFFC8FFF7).withValues(alpha: latest ? .86 : .51);
    canvas.drawPath(side, edge);
    canvas.drawPath(roof, edge);
    canvas.drawRect(face, edge);
    canvas.drawCircle(
      face.center,
      unit * .16,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = .9
        ..color = const Color(0xFF07343C).withValues(alpha: .68),
    );
    canvas.drawCircle(
      face.center,
      unit * .052,
      Paint()..color = const Color(0xFFD8FFF7),
    );
  }

  @override
  bool shouldRepaint(_BlockCube oldDelegate) =>
      oldDelegate.color != color ||
      oldDelegate.latest != latest ||
      oldDelegate.motion != motion;
}
