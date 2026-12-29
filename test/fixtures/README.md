# Test images

`frame.mp4` is a single H.265 frame, tagged `hev1` like go2rtc does. It shows a full row of four cars from above,
made from a photo taken for this project, with the licence plates covered.

## Street photos

`test/recognition.test.js` runs the real model on the photos in `street`. All of them are made from one photo
taken for this project. It is cropped and the licence plates are covered.

| File           | Shows                                              |
| -------------- | -------------------------------------------------- |
| `occupied.jpg` | a full row seen from above                         |
| `free.jpg`     | the same view without the middle car, painted over |
| `empty.jpg`    | the same view without cars, painted over           |
| `dark.jpg`     | `occupied.jpg`, but darker                         |
| `turned.jpg`   | the same row as if the camera was turned           |
