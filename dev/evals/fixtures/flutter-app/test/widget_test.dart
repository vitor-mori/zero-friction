import 'package:flutter_test/flutter_test.dart';
import 'package:field_log/main.dart';

void main() {
  testWidgets('shows title', (tester) async {
    await tester.pumpWidget(const FieldLogApp());
    expect(find.text('Field log'), findsOneWidget);
  });
}
