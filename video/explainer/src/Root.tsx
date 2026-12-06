import { Composition } from "remotion";
import { Explainer, totalFrames, type ExplainerProps } from "./Explainer";
import { ALL_SCENES, DEFAULT_ORDER } from "./scenes";

type InputProps = { captions?: boolean; order?: string[] };

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="Explainer"
      component={Explainer}
      fps={30}
      width={1920}
      height={1080}
      durationInFrames={totalFrames(DEFAULT_ORDER.map((id) => ALL_SCENES[id]), 30)}
      defaultProps={{ captions: true, scenes: DEFAULT_ORDER.map((id) => ALL_SCENES[id]) } satisfies ExplainerProps}
      calculateMetadata={({ props }) => {
        const p = props as ExplainerProps & InputProps;
        const scenes = (p.order ?? DEFAULT_ORDER).map((id) => ALL_SCENES[id]);
        return { durationInFrames: totalFrames(scenes, 30), props: { captions: p.captions ?? true, scenes } };
      }}
    />
  );
};
