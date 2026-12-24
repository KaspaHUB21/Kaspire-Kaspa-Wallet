import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../services/swapdusk.dart';

/// SwapDusk-inspired surfaces are local to the ZKAS swap, never the wallet.
class SwapLook {
  const SwapLook(this.light);
  factory SwapLook.of(BuildContext context) =>
      SwapLook(Theme.of(context).brightness == Brightness.light);
  final bool light;
  Color get page => light ? const Color(0xFFF9F5FF) : const Color(0xFF171026);
  Color get ink => light ? const Color(0xFF28183C) : const Color(0xFFF7EFFF);
  Color get quiet => light ? const Color(0xFF665382) : const Color(0xFFBDAAD6);
  Color get edge => light ? const Color(0xFFD8C7EB) : const Color(0xFF493469);
  Color get panel => light ? const Color(0xFFF2E9FC) : const Color(0xFF211733);
  Color get well => light ? const Color(0xFFFFFBFF) : const Color(0xFF120B1D);
  Color get purple => light ? const Color(0xFF7135BA) : const Color(0xFFC391FF);
  Color get mint => light ? const Color(0xFF007961) : const Color(0xFF59EFBD);
  Color get amber => light ? const Color(0xFF8C4900) : const Color(0xFFFFBC81);

  ThemeData theme(ThemeData base) => base.copyWith(
    scaffoldBackgroundColor: page,
    textTheme: base.textTheme.apply(bodyColor: ink, displayColor: ink),
    colorScheme: base.colorScheme.copyWith(
      surface: well,
      onSurface: ink,
      onSurfaceVariant: quiet,
      primary: purple,
      onPrimary: light ? Colors.white : well,
      outline: edge,
    ),
  );
}

class SwapSurface extends StatelessWidget {
  const SwapSurface({super.key, required this.child, this.deep = false});
  final Widget child;
  final bool deep;

  @override
  Widget build(BuildContext context) {
    final look = SwapLook.of(context);
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(22),
        border: Border.all(color: look.edge),
        gradient: deep
            ? LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [look.well, Color.lerp(look.well, look.panel, .3)!],
              )
            : null,
        color: deep ? null : look.panel,
      ),
      child: child,
    );
  }
}

class SwapCoinMark extends StatelessWidget {
  const SwapCoinMark(this.coin, {super.key, this.size = 28});
  final SwapCoin coin;
  final double size;
  @override
  Widget build(BuildContext context) => ClipOval(
    child: coin == SwapCoin.kas
        ? SvgPicture.asset('assets/swap/kas.svg', width: size, height: size)
        : Image.asset('assets/swap/zkas.png', width: size, height: size),
  );
}

class SwapCoinRoute extends StatelessWidget {
  const SwapCoinRoute(this.source, {super.key});
  final SwapCoin source;

  @override
  Widget build(BuildContext context) {
    final look = SwapLook.of(context);
    Widget end(SwapCoin coin) => Column(
      children: [
        Container(
          padding: const EdgeInsets.all(5),
          decoration: BoxDecoration(
            color: look.well,
            shape: BoxShape.circle,
            border: Border.all(color: look.edge),
          ),
          child: SwapCoinMark(coin, size: 31),
        ),
        const SizedBox(height: 4),
        Text(coin.id, style: const TextStyle(fontWeight: FontWeight.w800)),
      ],
    );
    Widget line(bool reverse) => Expanded(
      child: Container(
        height: 3,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(4),
          gradient: LinearGradient(
            colors: reverse
                ? [look.purple, look.edge]
                : [look.edge, look.purple],
          ),
        ),
      ),
    );
    return Semantics(
      label: '${source.id} to ${source.other.id} via SwapDusk',
      excludeSemantics: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            end(source),
            const SizedBox(width: 8),
            Expanded(
              child: SizedBox(
                height: 43,
                child: LayoutBuilder(
                  builder: (context, constraints) => Row(
                    children: [
                      line(false),
                      Container(
                        constraints: BoxConstraints(
                          maxWidth: constraints.maxWidth * .72,
                        ),
                        margin: const EdgeInsets.symmetric(horizontal: 6),
                        padding: const EdgeInsets.fromLTRB(10, 4, 9, 4),
                        decoration: BoxDecoration(
                          color: look.panel,
                          border: Border.all(color: look.edge),
                          borderRadius: BorderRadius.circular(30),
                        ),
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                'SwapDusk',
                                style: TextStyle(
                                  color: look.ink,
                                  fontSize: 12,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              const SizedBox(width: 3),
                              Icon(
                                Icons.arrow_forward_rounded,
                                size: 13,
                                color: look.purple,
                              ),
                            ],
                          ),
                        ),
                      ),
                      line(true),
                    ],
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            end(source.other),
          ],
        ),
      ),
    );
  }
}

class SwapPrivacyCard extends StatelessWidget {
  const SwapPrivacyCard({super.key});
  @override
  Widget build(BuildContext context) {
    final look = SwapLook.of(context);
    Widget row(SwapCoin coin) {
      final shielded = coin == SwapCoin.zkas;
      final tint = shielded ? look.mint : look.quiet;
      return Row(
        children: [
          SwapCoinMark(coin, size: 22),
          const SizedBox(width: 9),
          Expanded(
            child: Text(
              coin.id,
              style: const TextStyle(fontWeight: FontWeight.w800),
            ),
          ),
          for (final (letter, label) in const [
            ('S', 'Sender'),
            ('R', 'Receiver'),
            ('A', 'Amount'),
          ]) ...[
            const SizedBox(width: 5),
            Semantics(
              label: '$label ${shielded ? 'shielded' : 'visible'} on-chain',
              excludeSemantics: true,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(7),
                  border: Border.all(
                    color: shielded ? tint.withValues(alpha: .5) : look.edge,
                  ),
                  color: tint.withValues(alpha: .09),
                ),
                child: Text(
                  letter,
                  style: TextStyle(
                    color: tint,
                    fontSize: 11,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ),
            ),
          ],
        ],
      );
    }

    return SwapSurface(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'ON-CHAIN PRIVACY',
            style: TextStyle(
              color: look.quiet,
              fontSize: 11,
              letterSpacing: 1.4,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: 12),
          row(SwapCoin.kas),
          const SizedBox(height: 8),
          row(SwapCoin.zkas),
          const SizedBox(height: 12),
          Text(
            'KAS is visible on-chain. ZKAS shields sender, receiver and amount. SwapDusk still processes both sides.',
            style: TextStyle(color: look.quiet, fontSize: 13, height: 1.45),
          ),
        ],
      ),
    );
  }
}

class SwapStatusTimeline extends StatelessWidget {
  const SwapStatusTimeline({
    super.key,
    required this.step,
    this.depositId,
    this.payoutId,
    this.receiptVerified = false,
  });
  final int step;
  final String? depositId, payoutId;
  final bool receiptVerified;

  static const labels = [
    'Awaiting deposit',
    'Deposit seen',
    'Confirming',
    'Exchanging',
    'Preparing payout',
    'Payout submitted',
  ];
  static const icons = [
    Icons.south_rounded,
    Icons.visibility_outlined,
    Icons.hourglass_bottom_rounded,
    Icons.swap_horiz_rounded,
    Icons.near_me_outlined,
    Icons.check_rounded,
  ];

  @override
  Widget build(BuildContext context) {
    final look = SwapLook.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          'SWAP TIMELINE',
          style: TextStyle(
            color: look.quiet,
            fontSize: 11,
            letterSpacing: 1.4,
            fontWeight: FontWeight.w800,
          ),
        ),
        const SizedBox(height: 10),
        for (var index = 0; index < labels.length; index++)
          _TimelineRow(
            index: index,
            icon: icons[index],
            label: labels[index],
            step: step,
            receiptVerified: receiptVerified,
            hash: index == 1
                ? depositId
                : index == 5
                ? payoutId
                : null,
          ),
      ],
    );
  }
}

class _TimelineRow extends StatelessWidget {
  const _TimelineRow({
    required this.index,
    required this.icon,
    required this.label,
    required this.step,
    required this.receiptVerified,
    this.hash,
  });
  final int index, step;
  final IconData icon;
  final String label;
  final bool receiptVerified;
  final String? hash;

  @override
  Widget build(BuildContext context) {
    final look = SwapLook.of(context);
    final done = index < step || (receiptVerified && index == step);
    final active = index == step && !receiptVerified;
    final tint = done
        ? look.mint
        : active
        ? look.amber
        : look.quiet;
    return Stack(
      children: [
        Positioned(
          left: 17,
          top: index == 0 ? 17 : 0,
          bottom: index == 5 ? 21 : 0,
          child: Container(
            width: 3,
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [
                  active && index > 0
                      ? look.mint
                      : done
                      ? look.mint
                      : look.edge,
                  active
                      ? look.amber
                      : done
                      ? look.mint
                      : look.edge,
                ],
              ),
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                alignment: Alignment.center,
                width: 37,
                height: 37,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: done ? look.mint : look.well,
                  border: Border.all(
                    color: active
                        ? look.amber
                        : done
                        ? look.mint
                        : look.edge,
                    width: 2,
                  ),
                  boxShadow: active
                      ? [
                          BoxShadow(
                            color: look.amber.withValues(alpha: .22),
                            spreadRadius: 3,
                          ),
                        ]
                      : null,
                ),
                child: Icon(
                  done ? Icons.check_rounded : icon,
                  size: 19,
                  color: done ? (look.light ? Colors.white : look.well) : tint,
                ),
              ),
              const SizedBox(width: 13),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Padding(
                      padding: const EdgeInsets.only(top: 7, bottom: 4),
                      child: Semantics(
                        label:
                            '$label, ${done
                                ? 'complete'
                                : active
                                ? 'current step'
                                : 'pending'}',
                        excludeSemantics: true,
                        child: Text(
                          label,
                          style: TextStyle(
                            color: active
                                ? tint
                                : done
                                ? look.ink
                                : look.quiet,
                            fontSize: 15,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                    ),
                    if (hash case final value?)
                      SwapCopyChip(value, description: '$label transaction ID'),
                  ],
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class SwapCopyChip extends StatelessWidget {
  const SwapCopyChip(this.value, {super.key, required this.description});
  final String value, description;

  @override
  Widget build(BuildContext context) {
    final look = SwapLook.of(context);
    final short = value.length <= 16
        ? value
        : '${value.substring(0, 7)}…${value.substring(value.length - 6)}';
    return Semantics(
      label: 'Copy $description',
      child: OutlinedButton(
        style: OutlinedButton.styleFrom(
          foregroundColor: look.ink,
          backgroundColor: look.panel,
          side: BorderSide(color: look.edge),
          padding: const EdgeInsets.symmetric(horizontal: 10),
          minimumSize: const Size(48, 44),
          shape: const StadiumBorder(),
        ),
        onPressed: () async {
          await Clipboard.setData(ClipboardData(text: value));
          if (context.mounted) {
            ScaffoldMessenger.of(context)
                .showSnackBar(SnackBar(content: Text('$description copied')));
          }
        },
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(
              child: Text(
                short,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontFamily: 'monospace'),
              ),
            ),
            const SizedBox(width: 8),
            const Icon(Icons.copy_rounded, size: 14),
          ],
        ),
      ),
    );
  }
}

class SwapConfirmationMeter extends StatelessWidget {
  const SwapConfirmationMeter({
    super.key,
    required this.coin,
    required this.done,
    required this.requiredCount,
  });
  final SwapCoin coin;
  final int done, requiredCount;

  @override
  Widget build(BuildContext context) {
    final look = SwapLook.of(context);
    final percent = (done * 100 ~/ requiredCount).clamp(0, 100);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          label: '$done / $requiredCount ${coin.id} deposit confirmations',
          excludeSemantics: true,
          child: Text.rich(
            TextSpan(
              children: [
                TextSpan(text: '$done'),
                TextSpan(
                  text: ' / $requiredCount',
                  style: TextStyle(
                    color: look.quiet,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
            style: TextStyle(
              color: look.ink,
              fontSize: 35,
              height: 1.08,
              letterSpacing: -1.25,
              fontWeight: FontWeight.w900,
            ),
          ),
        ),
        const SizedBox(height: 5),
        Text(
          '${coin.network} deposit confirmations',
          style: TextStyle(color: look.quiet, fontSize: 13),
        ),
        const SizedBox(height: 14),
        Semantics(
          label: 'Deposit confirmation progress',
          value: '$percent%',
          child: ClipRRect(
            borderRadius: BorderRadius.circular(20),
            child: Container(
              height: 10,
              color: look.edge,
              alignment: Alignment.centerLeft,
              child: FractionallySizedBox(
                widthFactor: (done / requiredCount).clamp(0.0, 1.0).toDouble(),
                heightFactor: 1,
                child: const DecoratedBox(
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.all(Radius.circular(20)),
                    gradient: LinearGradient(
                      colors: [
                        Color(0xFF8947EC),
                        Color(0xFFD999FC),
                        Color(0xFFFFB66E),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(
              child: Text(
                percent == 100
                    ? 'Deposit fully confirmed'
                    : 'Waiting for network confirmations',
                style: TextStyle(color: look.quiet, fontSize: 13),
              ),
            ),
            const SizedBox(width: 10),
            Text(
              '$percent%',
              style: TextStyle(color: look.quiet, fontWeight: FontWeight.w800),
            ),
          ],
        ),
      ],
    );
  }
}
