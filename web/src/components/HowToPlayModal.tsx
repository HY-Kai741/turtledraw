import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { TurtleMascot } from "@/art/TurtleMascot";

export interface HowToPlayModalProps {
  open: boolean;
  onClose: () => void;
}

const STEPS = [
  {
    title: "写下几行指令",
    body: "用「前进 80」「右转 90」「落笔」这样的龟语，像编程一样指挥乌龟。也可以点卡片按钮，拖都不用拖。",
  },
  {
    title: "让乌龟替你画",
    body: "运行程序，乌龟会沿着你的指令在画纸上留下轨迹。可以反复运行、清空、撤销，直到满意为止。",
  },
  {
    title: "朋友来猜词",
    body: "每回合由一位玩家当程序员，其他人根据画面和字数提示抢猜。猜得越快、猜中越早，分数越高。",
  },
];

/** Shared "how to play" explainer, reused by the home page and rooms. */
export function HowToPlayModal({ open, onClose }: HowToPlayModalProps) {
  return (
    <Modal open={open} onClose={onClose} title="怎么玩龟画" maxWidth="max-w-xl">
      <div className="mb-4 flex items-center gap-4">
        <TurtleMascot mood="happy" size={84} className="shrink-0" />
        <p className="font-serif text-[15px] leading-[1.8] text-mist/80">
          这是一场用代码画画、靠默契猜词的视觉小说式小游戏。你不必会画画，只要会数数、会转弯。
        </p>
      </div>
      <ol className="flex flex-col gap-3">
        {STEPS.map((step, i) => (
          <li key={step.title} className="flex gap-3">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo/25 font-sans text-[13px] font-bold text-indigo-200">
              {i + 1}
            </span>
            <div>
              <div className="font-sans text-[15px] font-bold text-mist">{step.title}</div>
              <p className="mt-1 font-serif text-[14px] leading-[1.8] text-mist/65">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-5 rounded-md border border-indigo/20 bg-night/40 px-3 py-2 text-[12px] leading-relaxed text-mist/50">
        小贴士：抬笔移动不会留下痕迹；「重复 4 {"{ 前进 80 右转 90 }"}」能画出一个正方形。
      </div>
      <div className="mt-5 flex justify-end">
        <Button variant="primary" onClick={onClose}>
          知道了，开始
        </Button>
      </div>
    </Modal>
  );
}
