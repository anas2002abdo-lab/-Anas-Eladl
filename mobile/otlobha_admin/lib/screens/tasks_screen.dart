import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../widgets/admin_ui.dart';
import 'order_detail_screen.dart';

class TasksScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final String? initialTaskId;
  final VoidCallback? onTasksChanged;

  const TasksScreen({
    super.key,
    required this.api,
    required this.user,
    this.initialTaskId,
    this.onTasksChanged,
  });

  @override
  State<TasksScreen> createState() => _TasksScreenState();
}

class _TasksScreenState extends State<TasksScreen> {
  String _statusFilter = 'all';
  bool _loading = true;
  bool _busy = false;
  Map<String, dynamic> _summary = {};
  List<Map<String, dynamic>> _tasks = [];
  String? _handledInitialTaskId;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant TasksScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialTaskId != null &&
        widget.initialTaskId!.isNotEmpty &&
        widget.initialTaskId != _handledInitialTaskId) {
      _handledInitialTaskId = widget.initialTaskId;
      _openTaskDetailById(widget.initialTaskId!);
    }
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await widget.api.fetchTasks(status: _statusFilter);
      if (!mounted) return;
      final list = (res['tasks'] as List? ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
      setState(() {
        _summary = Map<String, dynamic>.from(res['summary'] as Map? ?? {});
        _tasks = list;
      });
      if (widget.initialTaskId != null &&
          widget.initialTaskId!.isNotEmpty &&
          widget.initialTaskId != _handledInitialTaskId) {
        _handledInitialTaskId = widget.initialTaskId;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _openTaskDetailById(widget.initialTaskId!);
        });
      }
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openTaskDetailById(String taskId) async {
    try {
      final detail = await widget.api.fetchTaskDetail(taskId);
      if (!mounted) return;
      final task = Map<String, dynamic>.from(detail['task'] as Map? ?? {});
      final events = (detail['events'] as List? ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
      if (task.isNotEmpty) {
        await _showTaskDetailSheet(task, events);
      }
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _updateTaskStatus(
    String taskId, {
    String? status,
    String? staffNotes,
    String? assignedToId,
  }) async {
    setState(() => _busy = true);
    try {
      await widget.api.updateTask(taskId, {
        if (status != null) 'status': status,
        if (staffNotes != null && staffNotes.trim().isNotEmpty) 'staff_notes': staffNotes.trim(),
        if (assignedToId != null && assignedToId.isNotEmpty) 'assigned_to_id': assignedToId,
      });
      if (mounted) {
        showAdminSnack(context, 'تم تحديث حالة المهمة بنجاح');
      }
      await _load();
      widget.onTasksChanged?.call();
    } catch (e) {
      if (mounted) showAdminSnack(context, e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _showTaskDetailSheet(
    Map<String, dynamic> task,
    List<Map<String, dynamic>> events,
  ) async {
    final notesCtrl = TextEditingController(text: (task['staff_notes'] ?? '').toString());
    final taskId = (task['id'] ?? '').toString();
    final status = (task['status'] ?? 'new').toString();
    final relatedOrderId = (task['related_order_id'] ?? '').toString();
    final isMine = (task['assigned_to_id'] ?? '').toString() == widget.user.id;
    final canAct = isMine || widget.user.isSuperAdmin;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        final p = AdminPalette.of(ctx);
        return Directionality(
          textDirection: TextDirection.rtl,
          child: Padding(
            padding: EdgeInsets.only(
              right: 18,
              left: 18,
              top: 16,
              bottom: MediaQuery.of(ctx).viewInsets.bottom + 20,
            ),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Center(
                    child: Container(
                      width: 44,
                      height: 4,
                      decoration: BoxDecoration(
                        color: p.border,
                        borderRadius: BorderRadius.circular(4),
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      StatusPill(text: taskStatusLabelAr(status), color: taskStatusColor(status)),
                      const SizedBox(width: 8),
                      StatusPill(
                        text: taskTypeLabelAr((task['task_type'] ?? 'general').toString()),
                        color: AdminPalette.purpleGlow,
                      ),
                      const Spacer(),
                      StatusPill(
                        text: severityLabelAr((task['priority'] ?? 'important').toString()),
                        color: severityColor((task['priority'] ?? 'important').toString()),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Text(
                    (task['title_ar'] ?? '').toString(),
                    style: TextStyle(color: p.ink, fontSize: 16.5, fontWeight: FontWeight.w800),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    (task['description_ar'] ?? '').toString(),
                    style: TextStyle(color: p.muted, fontSize: 13.5, height: 1.5),
                  ),
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: p.surfaceAlt,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: p.border),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        _detailRow(
                          p,
                          'المسؤول:',
                          '${task['assigned_to_name'] ?? '—'} (${roleLabelAr((task['assigned_to_role'] ?? '').toString())})',
                        ),
                        _detailRow(p, 'المُكلِّف:', (task['assigned_by_name'] ?? '—').toString()),
                        if (task['due_at'] != null)
                          _detailRow(p, 'الموعد المستهدف:', formatShortTimestamp(task['due_at'])),
                        if (task['accepted_at'] != null)
                          _detailRow(p, 'وقت القبول:', formatShortTimestamp(task['accepted_at'])),
                        if (task['completed_at'] != null)
                          _detailRow(p, 'وقت الإنجاز:', formatShortTimestamp(task['completed_at'])),
                      ],
                    ),
                  ),
                  if (relatedOrderId.isNotEmpty && widget.user.canViewOrders) ...[
                    const SizedBox(height: 10),
                    OutlinedButton.icon(
                      onPressed: () {
                        Navigator.pop(ctx);
                        Navigator.of(context).push(
                          MaterialPageRoute(
                            builder: (_) => OrderDetailScreen(
                              api: widget.api,
                              user: widget.user,
                              orderId: relatedOrderId,
                            ),
                          ),
                        );
                      },
                      icon: const Icon(Icons.receipt_long_rounded),
                      label: Text('فتح الطلب المرتبط ($relatedOrderId)'),
                    ),
                  ],
                  if (canAct && status != 'completed') ...[
                    const SizedBox(height: 12),
                    TextField(
                      controller: notesCtrl,
                      maxLines: 2,
                      decoration: const InputDecoration(
                        labelText: 'ملاحظات الموظف / ما تم تنفيذه',
                        hintText: 'أضف تفاصيل الإجراء أو ملاحظة للإدارة...',
                      ),
                    ),
                    const SizedBox(height: 12),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        if (status == 'new' || status == 'delayed')
                          FilledButton.icon(
                            style: FilledButton.styleFrom(
                              backgroundColor: AdminPalette.orange,
                              foregroundColor: Colors.white,
                            ),
                            onPressed: _busy
                                ? null
                                : () async {
                                    Navigator.pop(ctx);
                                    await _updateTaskStatus(
                                      taskId,
                                      status: 'in_progress',
                                      staffNotes: notesCtrl.text,
                                    );
                                  },
                            icon: const Icon(Icons.play_arrow_rounded, size: 18),
                            label: const Text('قبول وبدء التنفيذ'),
                          ),
                        FilledButton.icon(
                          style: FilledButton.styleFrom(
                            backgroundColor: AdminPalette.emerald,
                            foregroundColor: Colors.white,
                          ),
                          onPressed: _busy
                              ? null
                              : () async {
                                  Navigator.pop(ctx);
                                  await _updateTaskStatus(
                                    taskId,
                                    status: 'completed',
                                    staffNotes: notesCtrl.text,
                                  );
                                },
                          icon: const Icon(Icons.check_circle_outline, size: 18),
                          label: const Text('تأكيد الإنجاز'),
                        ),
                        OutlinedButton.icon(
                          onPressed: _busy
                              ? null
                              : () async {
                                  Navigator.pop(ctx);
                                  await _updateTaskStatus(
                                    taskId,
                                    staffNotes: notesCtrl.text,
                                  );
                                },
                          icon: const Icon(Icons.note_add_outlined, size: 18),
                          label: const Text('حفظ الملاحظة فقط'),
                        ),
                      ],
                    ),
                  ],
                  if (events.isNotEmpty) ...[
                    const SizedBox(height: 16),
                    Text(
                      'سجل الإسناد والتعديلات',
                      style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w800),
                    ),
                    const SizedBox(height: 8),
                    ...events.map((ev) => Container(
                          margin: const EdgeInsets.only(bottom: 6),
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                          decoration: BoxDecoration(
                            color: p.surfaceAlt,
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: p.border),
                          ),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Icon(Icons.history_rounded, size: 15, color: AdminPalette.purpleGlow),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  '${ev['actor_name'] ?? ''}: ${ev['note'] ?? ev['event_type'] ?? ''}',
                                  style: TextStyle(color: p.ink, fontSize: 12),
                                ),
                              ),
                              const SizedBox(width: 6),
                              Text(
                                formatShortTimestamp(ev['created_at']),
                                style: TextStyle(color: p.muted, fontSize: 10.5),
                              ),
                            ],
                          ),
                        )),
                  ],
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _detailRow(AdminPalette p, String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        children: [
          Text(label, style: TextStyle(color: p.muted, fontSize: 12, fontWeight: FontWeight.w700)),
          const SizedBox(width: 6),
          Expanded(
            child: Text(value, style: TextStyle(color: p.ink, fontSize: 12.5, fontWeight: FontWeight.w700)),
          ),
        ],
      ),
    );
  }

  Future<void> _showCreateTaskSheet() async {
    final titleCtrl = TextEditingController();
    final descCtrl = TextEditingController();
    final orderCtrl = TextEditingController();
    String selectedType = 'orders';
    String selectedPriority = 'important';
    int dueMinutes = 60;
    List<Map<String, dynamic>> assignees = [];
    String selectedAssigneeId = '';
    bool loadingStaff = true;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setSheetState) {
            final p = AdminPalette.of(ctx);

            Future<void> loadEligible(String type) async {
              setSheetState(() => loadingStaff = true);
              try {
                final list = await widget.api.fetchTaskAssignees(type);
                setSheetState(() {
                  assignees = list;
                  selectedAssigneeId = list.isNotEmpty ? (list.first['id'] ?? '').toString() : '';
                  loadingStaff = false;
                });
              } catch (_) {
                setSheetState(() {
                  assignees = [];
                  selectedAssigneeId = '';
                  loadingStaff = false;
                });
              }
            }

            if (loadingStaff && assignees.isEmpty) {
              Future.microtask(() => loadEligible(selectedType));
            }

            return Directionality(
              textDirection: TextDirection.rtl,
              child: Padding(
                padding: EdgeInsets.only(
                  right: 18,
                  left: 18,
                  top: 16,
                  bottom: MediaQuery.of(ctx).viewInsets.bottom + 20,
                ),
                child: SingleChildScrollView(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        'إسناد مهمة أو تكليف تشغيلي جديد',
                        style: TextStyle(color: p.ink, fontSize: 16.5, fontWeight: FontWeight.w800),
                      ),
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String>(
                        value: selectedType,
                        decoration: const InputDecoration(labelText: 'نوع المهمة (يصفّي الموظفين حسب الاختصاص)'),
                        items: const [
                          DropdownMenuItem(value: 'orders', child: Text('متابعة الطلبات (تشغيل)')),
                          DropdownMenuItem(value: 'fleet', child: Text('الكباتن والأسطول (تشغيل)')),
                          DropdownMenuItem(value: 'merchants', child: Text('المتاجر والتجهيز (تشغيل)')),
                          DropdownMenuItem(value: 'support', child: Text('الدعم الفني والتذاكر (دعم)')),
                          DropdownMenuItem(value: 'complaints', child: Text('الشكاوى والتصعيد (دعم)')),
                          DropdownMenuItem(value: 'finance', child: Text('المالية والمحافظ (مالية)')),
                          DropdownMenuItem(value: 'settlements', child: Text('التسويات والتحويلات (مالية)')),
                          DropdownMenuItem(value: 'general', child: Text('تكليف إداري عام (كل الفريق)')),
                        ],
                        onChanged: (v) {
                          if (v != null) {
                            selectedType = v;
                            loadEligible(v);
                          }
                        },
                      ),
                      const SizedBox(height: 10),
                      if (loadingStaff)
                        const Padding(
                          padding: EdgeInsets.symmetric(vertical: 10),
                          child: Center(child: CircularProgressIndicator()),
                        )
                      else
                        DropdownButtonFormField<String>(
                          value: assignees.any((a) => '${a['id']}' == selectedAssigneeId)
                              ? selectedAssigneeId
                              : null,
                          decoration: const InputDecoration(labelText: 'الموظف المسؤول'),
                          items: assignees.map((emp) {
                            return DropdownMenuItem<String>(
                              value: '${emp['id']}',
                              child: Text(
                                '${emp['full_name']} — ${emp['role_name_ar']} (مفتوحة: ${emp['open_tasks_count'] ?? 0})',
                                overflow: TextOverflow.ellipsis,
                              ),
                            );
                          }).toList(),
                          onChanged: (v) => setSheetState(() => selectedAssigneeId = v ?? ''),
                        ),
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          Expanded(
                            child: DropdownButtonFormField<String>(
                              value: selectedPriority,
                              decoration: const InputDecoration(labelText: 'الأولوية'),
                              items: const [
                                DropdownMenuItem(value: 'urgent', child: Text('عاجل')),
                                DropdownMenuItem(value: 'important', child: Text('مهم')),
                                DropdownMenuItem(value: 'normal', child: Text('عادي')),
                              ],
                              onChanged: (v) => setSheetState(() => selectedPriority = v ?? 'important'),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: DropdownButtonFormField<int>(
                              value: dueMinutes,
                              decoration: const InputDecoration(labelText: 'المهلة'),
                              items: const [
                                DropdownMenuItem(value: 15, child: Text('15 دقيقة')),
                                DropdownMenuItem(value: 30, child: Text('30 دقيقة')),
                                DropdownMenuItem(value: 60, child: Text('ساعة')),
                                DropdownMenuItem(value: 120, child: Text('ساعتين')),
                                DropdownMenuItem(value: 240, child: Text('4 ساعات')),
                              ],
                              onChanged: (v) => setSheetState(() => dueMinutes = v ?? 60),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: titleCtrl,
                        decoration: const InputDecoration(labelText: 'عنوان المهمة'),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: descCtrl,
                        maxLines: 3,
                        decoration: const InputDecoration(labelText: 'تفاصيل وتعليمات التنفيذ'),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: orderCtrl,
                        textDirection: TextDirection.ltr,
                        decoration: const InputDecoration(labelText: 'معرف طلب مرتبط (اختياري)'),
                      ),
                      const SizedBox(height: 14),
                      FilledButton.icon(
                        style: FilledButton.styleFrom(
                          backgroundColor: AdminPalette.purple,
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(vertical: 14),
                        ),
                        onPressed: selectedAssigneeId.isEmpty
                            ? null
                            : () async {
                                if (titleCtrl.text.trim().length < 3 || descCtrl.text.trim().length < 3) {
                                  showAdminSnack(context, 'يرجى إدخال عنوان وتفاصيل المهمة', isError: true);
                                  return;
                                }
                                Navigator.pop(ctx);
                                setState(() => _busy = true);
                                try {
                                  await widget.api.createTask(
                                    titleAr: titleCtrl.text,
                                    descriptionAr: descCtrl.text,
                                    taskType: selectedType,
                                    priority: selectedPriority,
                                    assignedToId: selectedAssigneeId,
                                    dueInMinutes: dueMinutes,
                                    relatedOrderId: orderCtrl.text,
                                  );
                                  if (mounted) {
                                    showAdminSnack(context, 'تم إسناد المهمة وإرسال إشعار فوري للموظف');
                                  }
                                  await _load();
                                  widget.onTasksChanged?.call();
                                } catch (e) {
                                  if (mounted) showAdminSnack(context, e.toString(), isError: true);
                                } finally {
                                  if (mounted) setState(() => _busy = false);
                                }
                              },
                        icon: const Icon(Icons.send_rounded),
                        label: const Text('إسناد المهمة وإرسال إشعار فوري'),
                      ),
                    ],
                  ),
                ),
              ),
            );
          },
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final filters = const [
      ('all', 'الكل'),
      ('new', 'جديدة'),
      ('in_progress', 'قيد التنفيذ'),
      ('delayed', 'متأخرة'),
      ('completed', 'مكتملة'),
    ];

    return Scaffold(
      backgroundColor: Colors.transparent,
      floatingActionButton: widget.user.isSuperAdmin
          ? FloatingActionButton.extended(
              backgroundColor: AdminPalette.orange,
              foregroundColor: Colors.white,
              onPressed: _busy ? null : _showCreateTaskSheet,
              icon: const Icon(Icons.add_task_rounded),
              label: const Text('تكليف جديد', style: TextStyle(fontWeight: FontWeight.w800)),
            )
          : null,
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 6),
            child: Row(
              children: [
                _MiniCounter(
                  label: 'جديدة',
                  count: '${_summary['new_count'] ?? 0}',
                  color: AdminPalette.blue,
                ),
                const SizedBox(width: 8),
                _MiniCounter(
                  label: 'قيد التنفيذ',
                  count: '${_summary['in_progress_count'] ?? 0}',
                  color: AdminPalette.orange,
                ),
                const SizedBox(width: 8),
                _MiniCounter(
                  label: 'متأخرة',
                  count: '${_summary['delayed_count'] ?? 0}',
                  color: AdminPalette.danger,
                ),
                const SizedBox(width: 8),
                _MiniCounter(
                  label: 'مكتملة',
                  count: '${_summary['completed_count'] ?? 0}',
                  color: AdminPalette.emerald,
                ),
              ],
            ),
          ),
          SizedBox(
            height: 44,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 14),
              children: filters.map((f) {
                final selected = _statusFilter == f.$1;
                return Padding(
                  padding: const EdgeInsets.only(left: 8),
                  child: ChoiceChip(
                    label: Text(f.$2),
                    selected: selected,
                    selectedColor: AdminPalette.purple,
                    labelStyle: TextStyle(
                      color: selected ? Colors.white : p.ink,
                      fontWeight: FontWeight.w700,
                      fontSize: 12,
                    ),
                    onSelected: (_) {
                      setState(() => _statusFilter = f.$1);
                      _load();
                    },
                  ),
                );
              }).toList(),
            ),
          ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : RefreshIndicator(
                    onRefresh: _load,
                    child: _tasks.isEmpty
                        ? ListView(
                            children: const [
                              SizedBox(height: 70),
                              AdminEmptyState(
                                icon: Icons.task_alt_rounded,
                                title: 'لا توجد مهام حالياً',
                                subtitle: 'جميع التكليفات والمهام التشغيلية محدثة بالكامل',
                              ),
                            ],
                          )
                        : ListView.builder(
                            padding: const EdgeInsets.fromLTRB(14, 8, 14, 90),
                            itemCount: _tasks.length,
                            itemBuilder: (_, idx) {
                              final t = _tasks[idx];
                              final status = (t['status'] ?? 'new').toString();
                              final priority = (t['priority'] ?? 'important').toString();
                              return Padding(
                                padding: const EdgeInsets.only(bottom: 10),
                                child: AdminSurfaceCard(
                                  borderColor: status == 'delayed'
                                      ? AdminPalette.danger.withValues(alpha: 0.7)
                                      : null,
                                  onTap: () => _openTaskDetailById((t['id'] ?? '').toString()),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        children: [
                                          StatusPill(
                                            text: taskStatusLabelAr(status),
                                            color: taskStatusColor(status),
                                            solid: status == 'delayed',
                                          ),
                                          const SizedBox(width: 6),
                                          StatusPill(
                                            text: taskTypeLabelAr((t['task_type'] ?? 'general').toString()),
                                            color: AdminPalette.purpleGlow,
                                          ),
                                          const Spacer(),
                                          if (priority == 'urgent')
                                            const StatusPill(text: 'عاجل', color: AdminPalette.danger, solid: true)
                                          else
                                            Text(
                                              formatRelativeAr(t['created_at']),
                                              style: TextStyle(color: p.muted, fontSize: 11),
                                            ),
                                        ],
                                      ),
                                      const SizedBox(height: 8),
                                      Text(
                                        (t['title_ar'] ?? '').toString(),
                                        style: TextStyle(
                                          color: p.ink,
                                          fontSize: 14.5,
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                      const SizedBox(height: 4),
                                      Text(
                                        (t['description_ar'] ?? '').toString(),
                                        maxLines: 2,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(color: p.muted, fontSize: 12.5, height: 1.35),
                                      ),
                                      const SizedBox(height: 10),
                                      Row(
                                        children: [
                                          const Icon(Icons.person_outline_rounded, size: 15, color: AdminPalette.purpleGlow),
                                          const SizedBox(width: 4),
                                          Expanded(
                                            child: Text(
                                              '${t['assigned_to_name'] ?? '—'}',
                                              style: TextStyle(
                                                color: p.ink,
                                                fontSize: 12,
                                                fontWeight: FontWeight.w700,
                                              ),
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                          ),
                                          if (t['due_at'] != null) ...[
                                            Icon(
                                              Icons.schedule_rounded,
                                              size: 14,
                                              color: status == 'delayed' ? AdminPalette.danger : p.muted,
                                            ),
                                            const SizedBox(width: 3),
                                            Text(
                                              formatShortTimestamp(t['due_at']),
                                              style: TextStyle(
                                                color: status == 'delayed' ? AdminPalette.danger : p.muted,
                                                fontSize: 11.5,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                          ],
                                        ],
                                      ),
                                      if ((t['staff_notes'] ?? '').toString().isNotEmpty) ...[
                                        const SizedBox(height: 8),
                                        Container(
                                          width: double.infinity,
                                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                          decoration: BoxDecoration(
                                            color: p.surfaceAlt,
                                            borderRadius: BorderRadius.circular(10),
                                          ),
                                          child: Text(
                                            'ملاحظة: ${t['staff_notes']}',
                                            maxLines: 2,
                                            overflow: TextOverflow.ellipsis,
                                            style: TextStyle(color: p.muted, fontSize: 11.5),
                                          ),
                                        ),
                                      ],
                                    ],
                                  ),
                                ),
                              );
                            },
                          ),
                  ),
          ),
        ],
      ),
    );
  }
}

class _MiniCounter extends StatelessWidget {
  final String label;
  final String count;
  final Color color;

  const _MiniCounter({
    required this.label,
    required this.count,
    required this.color,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 6),
        decoration: BoxDecoration(
          color: p.surface,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: color.withValues(alpha: 0.45)),
        ),
        child: Column(
          children: [
            Text(
              count,
              style: TextStyle(color: color, fontSize: 16, fontWeight: FontWeight.w900),
            ),
            Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(color: p.muted, fontSize: 10.5, fontWeight: FontWeight.w700),
            ),
          ],
        ),
      ),
    );
  }
}
