import 'package:flutter/material.dart';

Future<void> showMainnetOnlyInfo(
  BuildContext context,
  String feature,
) => showDialog<void>(
  context: context,
  builder: (dialog) => AlertDialog(
    icon: const Icon(Icons.info_outline),
    title: const Text('Kaspa Mainnet only'),
    content: Text(
      '$feature\n\nThis feature is only available on Kaspa Layer 1 Mainnet. '
      'To use it, select Layer 1 in the network menu.',
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(dialog),
        child: const Text('OK'),
      ),
    ],
  ),
);
