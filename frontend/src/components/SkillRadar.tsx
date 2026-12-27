import React from 'react';
import {
  Radar,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  ResponsiveContainer,
} from 'recharts';

interface SkillRadarProps {
  data?: { subject: string; A: number; fullMark: number }[];
}

const defaultData = [
  { subject: 'Technical', A: 85, fullMark: 100 },
  { subject: 'Soft Skills', A: 70, fullMark: 100 },
  { subject: 'Experience', A: 60, fullMark: 100 },
  { subject: 'Readiness', A: 90, fullMark: 100 },
  { subject: 'Impact', A: 75, fullMark: 100 },
];

export const SkillRadar: React.FC<SkillRadarProps> = ({ data = defaultData }) => {
  return (
    <div className="w-full h-[300px] bg-slate-900/50 rounded-2xl p-4 border border-slate-800 backdrop-blur-sm">
      <h3 className="text-sm font-semibold text-slate-400 mb-2 uppercase tracking-wider">
        AI Talent Graph
      </h3>
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart cx="50%" cy="50%" outerRadius="80%" data={data}>
          <PolarGrid stroke="#334155" />
          <PolarAngleAxis
            dataKey="subject"
            tick={{ fill: '#94a3b8', fontSize: 10 }}
          />
          <PolarRadiusAxis angle={30} domain={[0, 100]} tick={false} axisLine={false} />
          <Radar
            name="Skills"
            dataKey="A"
            stroke="#ff6b4a"
            fill="#ff6b4a"
            fillOpacity={0.6}
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
};
