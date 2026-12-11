import 'package:flutter/material.dart';
import '../core/api_client.dart';
import '../core/captain_theme.dart';
import 'register_kyc_screen.dart';

class CaptainLoginScreen extends StatefulWidget {
  final OtlobhaCaptainApi api;
  final void Function(String captainId) onLoggedIn;

  const CaptainLoginScreen({super.key, required this.api, required this.onLoggedIn});

  @override
  State<CaptainLoginScreen> createState() => _CaptainLoginScreenState();
}

class _CaptainLoginScreenState extends State<CaptainLoginScreen> {
  final TextEditingController _usernameCtrl = TextEditingController();
  final TextEditingController _passwordCtrl = TextEditingController();
  bool _obscure = true;
  bool _loading = false;

  @override
  void dispose() {
    _usernameCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final username = _usernameCtrl.text.trim();
    final password = _passwordCtrl.text;
    if (username.isEmpty || password.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('أدخل اسم المستخدم وكلمة المرور')),
      );
      return;
    }
    setState(() => _loading = true);
    try {
      final res = await widget.api.loginCaptain(username, password);
      final cap = res['captain'] as Map<String, dynamic>?;
      final id = cap?['id']?.toString() ?? '';
      if (id.isNotEmpty && mounted) {
        widget.onLoggedIn(id);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
        );
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: CaptainBrand.canvas,
      body: Column(
        children: [
          // Curved Otlobha Crimson Brand Top Header
          Container(
            width: double.infinity,
            padding: EdgeInsets.fromLTRB(20, MediaQuery.of(context).padding.top + 28, 20, 34),
            decoration: const BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topRight,
                end: Alignment.bottomLeft,
                colors: [CaptainBrand.crimsonBright, CaptainBrand.crimson, CaptainBrand.crimsonDark],
              ),
              borderRadius: BorderRadius.vertical(bottom: Radius.circular(32)),
            ),
            child: Column(
              children: [
                Container(
                  width: 96,
                  height: 96,
                  padding: const EdgeInsets.all(6),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    shape: BoxShape.circle,
                    border: Border.all(color: CaptainBrand.gold, width: 3),
                    boxShadow: const [
                      BoxShadow(color: Color(0x33000000), blurRadius: 16, offset: Offset(0, 6)),
                    ],
                  ),
                  child: ClipOval(
                    child: Image.asset('assets/images/otlobha_logo.jpg', fit: BoxFit.contain),
                  ),
                ),
                const SizedBox(height: 14),
                const Text(
                  'اطلبها كابتن',
                  style: TextStyle(fontSize: 22, fontWeight: FontWeight.w900, color: Colors.white),
                ),
                const SizedBox(height: 4),
                const Text(
                  'سجّل الدخول لبدء استقبال الأوردرات والمشاوير',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 12.5, color: Colors.white70, fontWeight: FontWeight.w600),
                ),
              ],
            ),
          ),
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 22, 20, 24),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Container(
                    padding: const EdgeInsets.all(20),
                    decoration: CaptainBrand.elevatedCard(radius: 24),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Directionality(
                          textDirection: TextDirection.ltr,
                          child: TextField(
                            controller: _usernameCtrl,
                            decoration: const InputDecoration(
                              labelText: 'اسم المستخدم (Username)',
                              hintText: 'captain1',
                              prefixIcon: Icon(Icons.person_outline_rounded, color: CaptainBrand.crimson),
                            ),
                          ),
                        ),
                        const SizedBox(height: 14),
                        Directionality(
                          textDirection: TextDirection.ltr,
                          child: TextField(
                            controller: _passwordCtrl,
                            obscureText: _obscure,
                            onSubmitted: (_) => _submit(),
                            decoration: InputDecoration(
                              labelText: 'كلمة المرور (Password)',
                              prefixIcon: const Icon(Icons.lock_outline_rounded, color: CaptainBrand.crimson),
                              suffixIcon: IconButton(
                                icon: Icon(_obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                                onPressed: () => setState(() => _obscure = !_obscure),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(height: 20),
                        ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: CaptainBrand.crimson,
                            foregroundColor: Colors.white,
                            minimumSize: const Size.fromHeight(50),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                            elevation: 0,
                          ),
                          onPressed: _loading ? null : _submit,
                          icon: const Icon(Icons.login_rounded),
                          label: Text(
                            _loading ? 'جاري التحقق...' : 'تسجيل الدخول',
                            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w900),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),
                  OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size.fromHeight(48),
                      foregroundColor: CaptainBrand.crimson,
                      side: const BorderSide(color: CaptainBrand.crimsonBorder, width: 1.5),
                      backgroundColor: Colors.white,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                    ),
                    onPressed: () async {
                      await Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (_) => RegisterKycScreen(
                            api: widget.api,
                            onRegistered: (newId) {
                              Navigator.pop(context);
                              widget.onLoggedIn(newId);
                            },
                          ),
                        ),
                      );
                    },
                    icon: const Icon(Icons.person_add_alt_1_rounded),
                    label: const Text(
                      'تسجيل طيار جديد (إرسال البيانات للمراجعة)',
                      style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
