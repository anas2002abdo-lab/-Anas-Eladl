import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Shield, Star, MapPin, Award, CheckCircle2, Flame, Car, User } from 'lucide-react';

interface Props {
  open: boolean;
  orderNumber: string;
  isAr: boolean;
  onComplete: () => void;
}

export function DeliveryMissionCinematicModal({ open, orderNumber, isAr, onComplete }: Props) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [timeLeft, setTimeLeft] = useState<number>(8);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);
  const animFrameRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setTimeLeft(8);

    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setTimeout(() => {
            onComplete();
          }, 300);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [open, onComplete]);

  useEffect(() => {
    if (!open || !mountRef.current) return;
    const container = mountRef.current;
    container.innerHTML = '';

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setWebglFailed(true);
      return;
    }

    renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0f172a); // Cinematic dark night/sunset ambience
    scene.fog = new THREE.FogExp2(0x0f172a, 0.035);

    const camera = new THREE.PerspectiveCamera(
      60,
      (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight),
      0.1,
      1000
    );
    camera.position.set(0, 4, 12);

    // Lighting (Burgundy red and Golden yellow Otlobha theme + cinematic garage lights)
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.7);
    scene.add(ambientLight);

    const dirLight = new THREE.DirectionalLight(0xf5a623, 1.5); // Golden yellow
    dirLight.position.set(10, 20, 10);
    scene.add(dirLight);

    const redSpot = new THREE.PointLight(0xa92224, 5, 25); // Burgundy red
    redSpot.position.set(-6, 5, -3);
    scene.add(redSpot);

    const blueSpot = new THREE.PointLight(0x38bdf8, 3, 20); // Neon blue accent
    blueSpot.position.set(6, 5, -3);
    scene.add(blueSpot);

    // Environment: Garage Floor & Walls
    const floorGeo = new THREE.PlaneGeometry(50, 50);
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.3, metalness: 0.8 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    // Luxury Sports Car (GTA style red sports car with golden yellow accents)
    const carGroup = new THREE.Group();

    // Car Body
    const bodyGeo = new THREE.BoxGeometry(3.6, 1.1, 7);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xa92224, metalness: 0.9, roughness: 0.2 }); // Otlobha Burgundy Red
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 0.8;
    carGroup.add(body);

    // Car Cabin
    const cabinGeo = new THREE.BoxGeometry(3.2, 0.9, 3.8);
    const cabinMat = new THREE.MeshStandardMaterial({ color: 0x090d16, metalness: 0.9, roughness: 0.1 });
    const cabin = new THREE.Mesh(cabinGeo, cabinMat);
    cabin.position.set(0, 1.6, 0.3);
    carGroup.add(cabin);

    // Gold Rims & Accents
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xf5a623, metalness: 1.0, roughness: 0.1 }); // Otlobha Golden Yellow
    const wheelGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.4, 32);
    wheelGeo.rotateZ(Math.PI / 2);

    const wheelPositions = [
      [-1.9, 0.5, 2.2],
      [1.9, 0.5, 2.2],
      [-1.9, 0.5, -2.2],
      [1.9, 0.5, -2.2],
    ];

    wheelPositions.forEach((pos) => {
      const wheel = new THREE.Mesh(wheelGeo, rimMat);
      wheel.position.set(pos[0], pos[1], pos[2]);
      carGroup.add(wheel);
    });

    carGroup.position.set(2, 0, -2);
    carGroup.rotation.y = -Math.PI / 6;
    scene.add(carGroup);

    // Courier Character (Seen from behind, wearing burgundy Otlobha t-shirt)
    const courierGroup = new THREE.Group();

    // Torso (Burgundy Red Otlobha Shirt)
    const torsoGeo = new THREE.BoxGeometry(0.9, 1.4, 0.5);
    const torsoMat = new THREE.MeshStandardMaterial({ color: 0xa92224, roughness: 0.7 });
    const torso = new THREE.Mesh(torsoGeo, torsoMat);
    torso.position.y = 1.6;
    courierGroup.add(torso);

    // Head
    const headGeo = new THREE.SphereGeometry(0.35, 32, 32);
    const headMat = new THREE.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.5 });
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.y = 2.5;
    courierGroup.add(head);

    // Backpack (Delivery Box)
    const bagGeo = new THREE.BoxGeometry(0.9, 1.0, 0.8);
    const bagMat = new THREE.MeshStandardMaterial({ color: 0xf5a623, roughness: 0.4 });
    const bag = new THREE.Mesh(bagGeo, bagMat);
    bag.position.set(0, 1.6, -0.6);
    courierGroup.add(bag);

    // Legs
    const legGeo = new THREE.BoxGeometry(0.35, 1.2, 0.4);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x111827 });
    const leftLeg = new THREE.Mesh(legGeo, legMat);
    leftLeg.position.set(-0.25, 0.6, 0);
    const rightLeg = new THREE.Mesh(legGeo, legMat);
    rightLeg.position.set(0.25, 0.6, 0);
    courierGroup.add(leftLeg);
    courierGroup.add(rightLeg);

    courierGroup.position.set(-1.5, 0, 1.5);
    courierGroup.rotation.y = Math.PI / 4; // Seen from behind walking towards car
    scene.add(courierGroup);

    // Animation Loop
    let clock = new THREE.Clock();
    const animate = () => {
      animFrameRef.current = requestAnimationFrame(animate);
      const elapsedTime = clock.getElapsedTime();

      // Cinematic Camera Orbit & Movement
      camera.position.x = Math.sin(elapsedTime * 0.3) * 10;
      camera.position.z = Math.cos(elapsedTime * 0.3) * 10 + 2;
      camera.position.y = 3.5 + Math.sin(elapsedTime * 0.5) * 0.8;
      camera.lookAt(0, 1.5, 0);

      // Subtle character walking animation
      courierGroup.position.z = 1.5 - Math.sin(elapsedTime * 3) * 0.4;
      leftLeg.rotation.x = Math.sin(elapsedTime * 6) * 0.5;
      rightLeg.rotation.x = -Math.sin(elapsedTime * 6) * 0.5;

      renderer.render(scene, camera);
    };

    animate();

    const handleResize = () => {
      if (!container) return;
      camera.aspect = (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    };

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      renderer.dispose();
      if (container) container.innerHTML = '';
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[9999] bg-slate-950 flex flex-col items-center justify-center overflow-hidden animate-fade-in font-sans">
      {/* 3D Canvas Container */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full z-0">
        {webglFailed && (
          <div className="w-full h-full bg-gradient-to-br from-[#A92224] to-slate-950 flex flex-col items-center justify-center text-white p-6">
            <Car className="w-20 h-20 text-[#F5A623] animate-bounce mb-4" />
            <h2 className="text-2xl font-black">مهمة التوصيل اكتملت!</h2>
          </div>
        )}
      </div>

      {/* GTA-Style HUD Overlay */}
      <div className="absolute inset-0 pointer-events-none z-10 flex flex-col justify-between p-4 sm:p-6 select-none">
        {/* Top Header: Mini-map (top-left) & Game Stats (top-right) */}
        <div className="flex items-start justify-between w-full">
          {/* Circular Mini-Map (Top Left) */}
          <div className="w-24 h-24 sm:w-32 sm:h-32 rounded-full border-4 border-white/80 bg-slate-900/90 shadow-2xl relative overflow-hidden flex items-center justify-center">
            {/* Radar Sweep Animation */}
            <div className="absolute inset-0 bg-gradient-to-tr from-emerald-500/20 to-transparent animate-spin rounded-full duration-1000" />
            <div className="w-3 h-3 bg-red-600 rounded-full animate-ping absolute z-10" />
            <div className="w-2.5 h-2.5 bg-yellow-400 rounded-full z-20 shadow-glow" />
            <div className="absolute bottom-2 text-[9px] font-mono font-bold text-white/90 bg-black/60 px-1.5 rounded">
              GPS: GIZA
            </div>
          </div>

          {/* Game Stats (Top Right) */}
          <div className="flex flex-col items-end gap-1.5 bg-black/60 backdrop-blur-md p-3 rounded-2xl border border-white/10 text-white shadow-xl">
            {/* Cash / Score */}
            <div className="text-xl sm:text-2xl font-black font-mono tracking-wider text-emerald-400 tabular-nums">
              $5,420 <span className="text-[10px] text-slate-400">OTL</span>
            </div>
            {/* Health / Armor Bars */}
            <div className="w-32 sm:w-40 space-y-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[9px] font-bold text-emerald-400 w-10">HEALTH</span>
                <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden border border-emerald-500/40">
                  <div className="w-full h-full bg-emerald-500 rounded-full" />
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[9px] font-bold text-sky-400 w-10">ARMOR</span>
                <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden border border-sky-500/40">
                  <div className="w-4/5 h-full bg-sky-500 rounded-full" />
                </div>
              </div>
            </div>
            {/* Wanted Level Stars */}
            <div className="flex items-center gap-1 text-yellow-400 pt-0.5">
              {[1, 2, 3, 4, 5].map((s) => (
                <Star key={s} className="w-3.5 h-3.5 fill-yellow-400 text-yellow-500 drop-shadow" />
              ))}
            </div>
          </div>
        </div>

        {/* Center Notification / Cinematic Title */}
        <div className="self-center text-center space-y-2 bg-black/40 backdrop-blur-sm px-6 py-3 rounded-2xl border border-white/10 shadow-2xl">
          <div className="flex items-center justify-center gap-2 text-yellow-400 font-black text-xs uppercase tracking-widest animate-pulse">
            <Award className="w-4 h-4 text-[#F5A623]" /> MISSION PASSED + RESPECT +$
          </div>
          <h1 className="text-2xl sm:text-4xl font-black text-white tracking-wide drop-shadow-lg">
            تم توصيل الأوردر بنجاح!
          </h1>
          <p className="text-xs text-slate-300 font-mono">رقم الطلب: #{orderNumber} · إغلاق تلقائي خلال {timeLeft} ثوانٍ</p>
        </div>

        {/* Bottom Mission Banner (GTA Style Red Banner) */}
        <div className="w-full max-w-xl mx-auto bg-[#A92224] border-2 border-[#F5A623] rounded-2xl p-4 shadow-[0_10px_30px_rgba(169,34,36,0.5)] flex items-center justify-between gap-4 animate-slide-up">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-white/10 flex items-center justify-center shrink-0 border border-white/20">
              <Car className="w-7 h-7 text-[#F5A623]" />
            </div>
            <div>
              <div className="text-[10px] font-bold text-yellow-200 uppercase tracking-widest">مهمة جديدة مكتملة</div>
              <div className="text-sm sm:text-base font-black text-white">«مهمة رقم 1: وصّل الأوردر للحبايب»</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onComplete}
            className="px-4 py-2 bg-[#F5A623] hover:bg-yellow-500 text-slate-950 font-black text-xs rounded-xl shadow transition cursor-pointer"
          >
            تخطي ومشاهدة الفاتورة
          </button>
        </div>
      </div>
    </div>
  );
}
