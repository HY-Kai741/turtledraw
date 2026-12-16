import { useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { SceneStage } from "@/components/ui/SceneStage";
import { DialoguePanel } from "@/components/ui/DialoguePanel";
import { ChoiceButton } from "@/components/ui/ChoiceButton";
import { Brand } from "@/components/Brand";
import { TurtleMascot } from "@/art/TurtleMascot";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";

export function NotFoundPage() {
  useDocumentTitle("找不到这一页");
  const navigate = useNavigate();
  return (
    <SceneStage variant="studio" contained={false}>
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[1120px] flex-col px-4 sm:px-6">
        <header className="py-4">
          <Brand />
        </header>
        <main className="flex flex-1 flex-col items-center justify-center py-10">
          <TurtleMascot mood="oops" size={130} className="mb-6" />
          <div className="w-full max-w-[560px]">
            <DialoguePanel
              name="阿龟"
              actions={
                <div className="flex flex-col gap-2 sm:flex-row">
                  <ChoiceButton icon={<ArrowLeft size={17} />} onClick={() => navigate("/")}>
                    回到首页
                  </ChoiceButton>
                </div>
              }
            >
              呃……这一页好像被海雾吞掉了。也许你要找的画室在别的方向。
            </DialoguePanel>
          </div>
        </main>
      </div>
    </SceneStage>
  );
}
