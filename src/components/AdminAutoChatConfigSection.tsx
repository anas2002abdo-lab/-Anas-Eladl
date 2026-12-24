import React, { useEffect, useState } from 'react';
import { MessageSquare, Image, Video, BarChart2, Save, CheckCircle2, Shield } from 'lucide-react';
import { api } from '../lib/api.ts';
import { apiUrl } from '../lib/apiBase.ts';

interface Props {
  isAr: boolean;
  onNotify: (msg: string) => void;
}

export function AdminAutoChatConfigSection({ isAr, onNotify }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [config, setConfig] = useState({
    enabled: true,
    message_type: 'text' as 'text' | 'image' | 'video' | 'poll',
    message_text: 'شكراً لطلبك من اطلبها! كيف تقيّم تجربتك معنا؟',
    media_url: '',
    poll_options: 'ممتاز, جيد جداً, مقبول, سيء',
    trigger_status: 'delivered' as 'on_the_way' | 'delivered',
  });

  useEffect(() => {
    loadConfig();
  }, []);

  const loadConfig = async () => {
    try {
      setLoading(true);
      const token = localStorage.getItem('otlobha_access_token');
      const res = await fetch(apiUrl('/api/admin/auto-chat-config'), {
        credentials: 'include',
        headers: {
          'X-Requested-With': 'XMLHttpRequest',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      }).then((r) => r.json());
      if (res && res.config) {
        setConfig({
          enabled: Boolean(res.config.enabled),
          message_type: res.config.message_type || 'text',
          message_text: res.config.message_text || '',
          media_url: res.config.media_url || '',
          poll_options: res.config.poll_options || '',
          trigger_status: res.config.trigger_status || 'delivered',
        });
      }
    } catch (err) {
      onNotify(isAr ? 'تعذر تحميل إعدادات الشات التلقائي' : 'Failed to load auto chat config');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      const token = localStorage.getItem('otlobha_access_token');
      const res = await fetch(apiUrl('/api/admin/auto-chat-config'), {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(config),
      }).then(r => r.json());

      if (res.ok) {
        onNotify(isAr ? 'تم حفظ إعدادات الشات التلقائي بنجاح' : 'Auto chat settings saved successfully');
      } else {
        throw new Error(res.error || 'Failed to save');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر الحفظ');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-xs text-slate-500">جاري تحميل إعدادات الشات التلقائي...</div>;
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-6 max-w-3xl mx-auto shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-100 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-[#A92224] text-white flex items-center justify-center shrink-0 shadow">
            <MessageSquare className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-900">إدارة الرسائل التلقائية في شات الطلب</h2>
            <p className="text-xs text-slate-500">تحكم بالرسالة التلقائية (صورة، فيديو، أو استفتاء) التي تُرسل للعميل في الشات بينه وبين الطيار</p>
          </div>
        </div>
        <div className="flex items-center gap-2 bg-emerald-50 text-emerald-800 px-3 py-1.5 rounded-xl text-xs font-bold border border-emerald-200">
          <Shield className="w-4 h-4" /> حصري للإدارة الرئيسية
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-5 text-xs">
        <div className="flex items-center justify-between p-4 bg-slate-50 rounded-xl border border-slate-200">
          <div>
            <span className="font-black text-slate-900 text-sm block">تفعيل الرسائل التلقائية في الشات</span>
            <span className="text-slate-500">إرسال رسالة آلية للعميل عند وصول الطلب للحالة المحددة</span>
          </div>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#A92224]"></div>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block font-black text-slate-700 mb-1.5">نوع الرسالة التلقائية</label>
            <select
              value={config.message_type}
              onChange={(e) => setConfig({ ...config, message_type: e.target.value as any })}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white font-bold"
            >
              <option value="text">رسالة نصية عادية</option>
              <option value="image">صورة إعلانية / ترويجية</option>
              <option value="video">رابط فيديو (YouTube / Vimeo / MP4)</option>
              <option value="poll">استفتاء / استبيان رأي تفاعلي</option>
            </select>
          </div>

          <div>
            <label className="block font-black text-slate-700 mb-1.5">وقت الإرسال (حالة الطلب)</label>
            <select
              value={config.trigger_status}
              onChange={(e) => setConfig({ ...config, trigger_status: e.target.value as any })}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white font-bold"
            >
              <option value="on_the_way">عند استلام الطيار للطلب (في الطريق)</option>
              <option value="delivered">عند اكتمال وتأكيد تسليم الطلب</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block font-black text-slate-700 mb-1.5">نص الرسالة أو سؤال الاستفتاء</label>
          <textarea
            rows={3}
            value={config.message_text}
            onChange={(e) => setConfig({ ...config, message_text: e.target.value })}
            placeholder="اكتب النص الذي سيظهر للعميل في الشات..."
            className="w-full p-3 rounded-xl border border-slate-300"
          />
        </div>

        {(config.message_type === 'image' || config.message_type === 'video') && (
          <div>
            <label className="block font-black text-slate-700 mb-1.5">
              {config.message_type === 'image' ? 'رابط الصورة (Image URL)' : 'رابط الفيديو (Video / Embed URL)'}
            </label>
            <input
              type="text"
              value={config.media_url}
              onChange={(e) => setConfig({ ...config, media_url: e.target.value })}
              placeholder={config.message_type === 'image' ? 'https://example.com/image.jpg' : 'https://www.youtube.com/watch?v=...'}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300"
            />
          </div>
        )}

        {config.message_type === 'poll' && (
          <div>
            <label className="block font-black text-slate-700 mb-1.5">خيارات الاستفتاء (مفصولة بفواصل)</label>
            <input
              type="text"
              value={config.poll_options}
              onChange={(e) => setConfig({ ...config, poll_options: e.target.value })}
              placeholder="ممتاز, جيد جداً, مقنع, بحاجة لتحسين"
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300"
            />
          </div>
        )}

        <button
          type="submit"
          disabled={saving}
          className="w-full py-3 bg-[#A92224] hover:bg-[#86191B] text-white font-black rounded-xl shadow-md transition flex items-center justify-center gap-2 cursor-pointer"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? 'جاري الحفظ...' : 'حفظ إعدادات الشات التلقائي وتطبيقها'}</span>
        </button>
      </form>
    </div>
  );
}
