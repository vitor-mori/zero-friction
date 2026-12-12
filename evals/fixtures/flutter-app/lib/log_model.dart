import 'package:flutter/foundation.dart';

class LogModel extends ChangeNotifier {
  final List<String> entries = [];
  void add(String e) { entries.add(e); notifyListeners(); }
}
