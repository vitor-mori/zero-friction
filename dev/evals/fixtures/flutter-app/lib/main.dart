import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import 'log_model.dart';

void main() => runApp(ChangeNotifierProvider(create: (_) => LogModel(), child: const FieldLogApp()));

class FieldLogApp extends StatelessWidget {
  const FieldLogApp({super.key});

  @override
  Widget build(BuildContext context) => const MaterialApp(home: Scaffold(body: Center(child: Text('Field log'))));
}
