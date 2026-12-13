# 번호판 판독 모델(다른 차 사진 찾기, 2026-12-13)

미니PC 안에서 사진 속 번호판을 읽는 데 쓴다(src/modules/platform/plate-read.ts). 사진은 밖으로 나가지 않는다.

| 파일 | 하는 일 | 원본 | 사용권 |
|---|---|---|---|
| plate-detect.onnx | 번호판 찾기(YOLOv9-t, 384×384) | ankandrew/open-image-models `yolo-v9-t-384-license-plate-end2end` | MIT |
| plate-ocr.onnx | 글자 읽기(숫자·영문, 128×64) | ankandrew/fast-plate-ocr `cct-s-v2-global-model` | MIT |

글자 읽기 모델은 한글을 모르므로 숫자만 쓴다(180두8049 → 1808049).
