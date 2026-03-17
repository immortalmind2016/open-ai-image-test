import cors from "cors";
import dotenv from "dotenv";
import express, { Request, Response } from "express";
import multer from "multer";
import OpenAI from "openai";
import { toFile } from "openai/uploads";

dotenv.config();

type OutfitInput = {
  outingType: string;
  timeOfOuting: string;
  heightCm: string;
  weightKg: string;
  stylePreference: string;
  budget: string;
  location: string;
  additionalNotes: string;
};

type LiveWeather = {
  cityName: string;
  temperatureC: number;
  windSpeedKmh: number;
  weatherDescription: string;
};

const app = express();
const port = Number(process.env.PORT ?? 3000);
const openAiModel = process.env.OPENAI_MODEL ?? "gpt-4.1";
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

app.use(cors());
app.use(express.json());
app.use(express.static("public"));

function weatherCodeToDescription(code: number): string {
  const map: Record<number, string> = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Light freezing drizzle",
    57: "Dense freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snow fall",
    73: "Moderate snow fall",
    75: "Heavy snow fall",
    77: "Snow grains",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Slight snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with slight hail",
    99: "Thunderstorm with heavy hail",
  };
  return map[code] ?? "Unknown weather";
}

async function getLiveWeather(location: string): Promise<LiveWeather> {
  const encodedLocation = encodeURIComponent(location);
  const geocodeRes = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodedLocation}&count=1&language=en&format=json`
  );

  if (!geocodeRes.ok) {
    throw new Error("Failed to geocode location.");
  }

  const geocodeData = (await geocodeRes.json()) as {
    results?: Array<{ name: string; latitude: number; longitude: number }>;
  };
  const firstResult = geocodeData.results?.[0];

  if (!firstResult) {
    throw new Error("Location not found.");
  }

  const weatherRes = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${firstResult.latitude}&longitude=${firstResult.longitude}&current=temperature_2m,weather_code,wind_speed_10m`
  );

  if (!weatherRes.ok) {
    throw new Error("Failed to fetch weather data.");
  }

  const weatherData = (await weatherRes.json()) as {
    current?: {
      temperature_2m?: number;
      weather_code?: number;
      wind_speed_10m?: number;
    };
  };

  if (
    typeof weatherData.current?.temperature_2m !== "number" ||
    typeof weatherData.current?.weather_code !== "number" ||
    typeof weatherData.current?.wind_speed_10m !== "number"
  ) {
    throw new Error("Incomplete weather data.");
  }

  return {
    cityName: firstResult.name,
    temperatureC: weatherData.current.temperature_2m,
    windSpeedKmh: weatherData.current.wind_speed_10m,
    weatherDescription: weatherCodeToDescription(weatherData.current.weather_code),
  };
}

function getOutfitPrompt(input: OutfitInput, weather: LiveWeather): string {
  return [
    "You are a personal stylist.",
    "Given the user's body photo and details, suggest a practical outfit.",
    "Use plain language and keep it specific.",
    "The full response must be in Egyptian Arabic dialect only (العامية المصرية).",
    "Do not use Modern Standard Arabic tone.",
    "Respond with section titles in Egyptian Arabic:",
    "1) الاقتراح الرئيسي للّباس",
    "2) لماذا هذا مناسب",
    "3) بدائل مناسبة",
    "4) الاكسسوارات والحذاء",
    "5) أشياء يفضل تجنبها",
    "6) ترشيحات قطع للشراء مع روابط",
    "   - اقترح 3 إلى 5 قطع واضحة (مثال: قميص كتاني بيج).",
    "   - لكل قطعة، اكتب رابطين فقط:",
    "     أ) رابط بحث شراء (Google Shopping أو Amazon/Noon search)",
    "     ب) رابط بحث صور (Google Images search)",
    "   - لا تكتب روابط منتجات وهمية أو روابط غير قابلة للفتح.",
    "   - اكتب الروابط بصيغة ماركداون واضحة: [اسم الرابط](https://example.com).",
    "",
    "User details:",
    `- Outing type: ${input.outingType}`,
    `- Time of outing: ${input.timeOfOuting}`,
    `- Location: ${input.location}`,
    `- Live weather location: ${weather.cityName}`,
    `- Live weather: ${weather.weatherDescription}`,
    `- Live temperature (C): ${weather.temperatureC}`,
    `- Live wind speed (km/h): ${weather.windSpeedKmh}`,
    `- Height (cm): ${input.heightCm}`,
    `- Weight (kg): ${input.weightKg}`,
    `- Style preference: ${input.stylePreference}`,
    `- Budget: ${input.budget}`,
    `- Additional notes: ${input.additionalNotes}`,
    "",
    "Important: Be respectful and avoid body-shaming language.",
  ].join("\n");
}

function getPreviewImagePrompt(suggestion: string): string {
  return [
    "عدّل صورة الشخص المرفقة عشان يلبس اللوك المقترح.",
    "المطلوب صورة واقعية كاملة للجسم بنفس هوية الشخص وملامحه.",
    "خلي اللبس مطابق قدر الإمكان للوصف ده:",
    suggestion,
    "",
    "قواعد مهمة:",
    "- حافظ على نفس الشخص (الوش والشكل العام).",
    "- غيّر اللبس فقط بما يناسب الاقتراح.",
    "- خلي الخلفية بسيطة وطبيعية.",
    "- بدون نصوص مكتوبة أو شعارات كبيرة.",
    "- الصورة تكون واضحة وعالية الجودة.",
  ].join("\n");
}

app.post(
  "/api/suggest-outfit",
  upload.single("photo"),
  async (req: Request, res: Response) => {
    try {
      if (!process.env.OPENAI_API_KEY) {
        return res.status(500).json({
          error: "OPENAI_API_KEY is missing. Add it in your .env file.",
        });
      }

      if (!req.file) {
        return res.status(400).json({ error: "Please upload a photo." });
      }

      const input: OutfitInput = {
        outingType: req.body.outingType ?? "",
        timeOfOuting: req.body.timeOfOuting ?? "",
        heightCm: req.body.heightCm ?? "",
        weightKg: req.body.weightKg ?? "",
        stylePreference: req.body.stylePreference ?? "",
        budget: req.body.budget ?? "",
        location: req.body.location ?? "",
        additionalNotes: req.body.additionalNotes ?? "",
      };
      const shouldGeneratePreview =
        req.body.generatePreview === "on" || req.body.generatePreview === "true";

      if (!input.location.trim()) {
        return res
          .status(400)
          .json({ error: "Please provide location to fetch weather." });
      }

      const liveWeather = await getLiveWeather(input.location.trim());

      const client = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY,
      });

      const imageBase64 = req.file.buffer.toString("base64");
      const imageDataUrl = `data:${req.file.mimetype};base64,${imageBase64}`;

      const response = await client.responses.create({
        model: openAiModel,
        instructions:
          "You are a fashion stylist assistant. Always answer in Egyptian Arabic dialect only (العامية المصرية), not formal Arabic. Do not use English words or Latin letters. Include practical shopping/search links when asked in the prompt.",
        input: [
          {
            role: "user",
            content: [
              { type: "input_text", text: getOutfitPrompt(input, liveWeather) },
              { type: "input_image", image_url: imageDataUrl, detail: "auto" },
            ],
          },
        ],
      });

      let previewImageDataUrl: string | null = null;
      let previewError: string | null = null;

      if (shouldGeneratePreview) {
        try {
          const photoFile = await toFile(
            req.file.buffer,
            req.file.originalname || "person.jpg",
            { type: req.file.mimetype }
          );

          const imageResponse = await client.images.edit({
            model: "chatgpt-image-latest",
            image: photoFile,
            prompt: getPreviewImagePrompt(response.output_text),
            size: "1024x1536",
            quality: "medium",
          });

          const imageBase64 = imageResponse.data?.[0]?.b64_json;
          if (imageBase64) {
            previewImageDataUrl = `data:image/png;base64,${imageBase64}`;
          } else {
            previewError = "Preview image was not returned by image model.";
          }
        } catch (imageGenerationError) {
          console.error(imageGenerationError);
          previewError = "Failed to generate preview image.";
        }
      }

      return res.json({
        suggestion: response.output_text,
        previewImageDataUrl,
        previewError,
      });
    } catch (error) {
      console.error(error);
      return res
        .status(500)
        .json({ error: "Failed to generate outfit suggestion." });
    }
  }
);

app.listen(port, () => {
  console.log(`Server is running at http://localhost:${port}`);
});
