# BlazeFace short-range: origen y licencia

`blaze_face_short_range.tflite` es el modelo de detección de rostros de MediaPipe (BlazeFace short-range, float16, versión 1), de Google, publicado bajo **Apache License 2.0**: https://www.apache.org/licenses/LICENSE-2.0

Se copió sin modificar de https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite (SHA-256 `b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f`).

Va en el repo porque `@mediapipe/tasks-vision` trae el WASM pero no los modelos, y el modelo de `@mediapipe/face_detection` no tiene los metadatos que pide Tasks Vision. Así la detección corre sin red al procesar.
