#!/usr/bin/env python3
"""クリップの mp4 から一定間隔でコマを取り、アニメ顔の位置（0〜1 の割合）を JSON に書く。

  faces.py --cascade <lbpcascade_animeface.xml> --out <json> [--step 0.5] <mp4>...
"""
import argparse
import json
import os

import cv2


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--cascade', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--step', type=float, default=0.5)
    parser.add_argument('files', nargs='+')
    args = parser.parse_args()
    cascade = cv2.CascadeClassifier(args.cascade)
    result = {}
    for file in args.files:
        cap = cv2.VideoCapture(file)
        fps = cap.get(cv2.CAP_PROP_FPS) or 30
        every = max(1, round(fps * args.step))
        frames = []
        index = 0
        while cap.grab():
            if index % every == 0:
                ok, image = cap.retrieve()
                if ok:
                    height, width = image.shape[:2]
                    gray = cv2.equalizeHist(cv2.cvtColor(cv2.resize(image, (1280, 720)), cv2.COLOR_BGR2GRAY))
                    faces = cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(40, 40))
                    frames.append({'t': round(index / fps, 2), 'faces': [
                        [round(float(v), 4) for v in ((x + w / 2) / 1280, (y + h / 2) / 720, w / 1280, h / 720)] for x, y, w, h in faces]})
            index += 1
        result[os.path.splitext(os.path.basename(file))[0]] = frames
    with open(args.out, 'w', encoding='utf-8') as f:
        json.dump(result, f)


if __name__ == '__main__':
    main()
